import "server-only";
import { Ratelimit } from "@upstash/ratelimit";
import { intEnv } from "@/lib/env";
import { ApiError } from "@/lib/http/errors";
import { getRedis } from "@/lib/redis";
import type { TokenRecord } from "./tokens";

type Duration = Parameters<typeof Ratelimit.slidingWindow>[1];

// Functions, not constants: env is read at call time. Also shown in the OpenAPI contract.
export const ipLimitPerMinute = () => intEnv("RATE_LIMIT_IP_PER_MINUTE", 20);
export const tokenLimitPerMinute = () => intEnv("RATE_LIMIT_TOKEN_PER_MINUTE", 10);

// One limiter per (name, limit): per-token daily limits differ between tokens.
const limiters = new Map<string, Ratelimit>();

function limiter(name: string, limit: number, window: Duration, algorithm: "sliding" | "fixed"): Ratelimit {
  const key = `${name}:${limit}`;
  let rl = limiters.get(key);
  if (!rl) {
    rl = new Ratelimit({
      redis: getRedis(),
      prefix: `rl:${name}`,
      limiter: algorithm === "sliding" ? Ratelimit.slidingWindow(limit, window) : Ratelimit.fixedWindow(limit, window),
    });
    limiters.set(key, rl);
  }
  return rl;
}

async function enforce(rl: Ratelimit, identifier: string): Promise<number> {
  const { success, reset, remaining, reason } = await rl.limit(identifier);
  // Upstash resolves success:true with reason "timeout" when Redis is slow (>5 s); fail closed instead.
  if (!success || reason === "timeout") {
    const retryAfter = Math.max(1, Math.ceil((reset - Date.now()) / 1000));
    throw new ApiError("rate_limited", { "Retry-After": String(retryAfter) });
  }
  return remaining;
}

/** Vercel sets x-real-ip / x-forwarded-for from the real client; a spoofed value elsewhere only shifts the IP bucket. */
export function getClientIp(req: Request): string {
  return (
    req.headers.get("x-real-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

/** First check on every authenticated route and on login, so failed auth attempts count too. */
export async function limitIp(req: Request): Promise<void> {
  await enforce(limiter("ip-min", ipLimitPerMinute(), "1 m", "sliding"), getClientIp(req));
}

/** Per-token limits: per minute (env) and per day (stored on the token). */
export async function limitToken(record: TokenRecord): Promise<{ requestsRemainingToday: number }> {
  await enforce(limiter("token-min", tokenLimitPerMinute(), "1 m", "sliding"), record.id);
  const requestsRemainingToday = await enforce(limiter("token-day", record.dailyRequestLimit, "1 d", "fixed"), record.id);
  return { requestsRemainingToday };
}
