import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http/errors";
import type { TokenRecord } from "./tokens";

// In-memory stand-in for Upstash Ratelimit (it runs Lua scripts on Redis, which a plain fake can't).
const hits = new Map<string, number>();
let timeout = false;
vi.mock("@/lib/redis", () => ({ getRedis: () => ({}) }));
vi.mock("@upstash/ratelimit", () => {
  class Ratelimit {
    constructor(private cfg: { prefix: string; limiter: { limit: number; windowMs: number } }) {}
    static slidingWindow = (limit: number) => ({ limit, windowMs: 60_000 });
    static fixedWindow = (limit: number) => ({ limit, windowMs: 86_400_000 });
    async limit(id: string) {
      if (timeout) return { success: true, remaining: 0, reset: Date.now(), reason: "timeout" };
      const key = `${this.cfg.prefix}:${id}`;
      const n = (hits.get(key) ?? 0) + 1;
      hits.set(key, n);
      const { limit, windowMs } = this.cfg.limiter;
      return { success: n <= limit, remaining: Math.max(0, limit - n), reset: Date.now() + windowMs };
    }
  }
  return { Ratelimit };
});

const { getClientIp, limitIp, limitToken } = await import("./rate-limit");

const record = { id: "t1", dailyRequestLimit: 3 } as TokenRecord;
const req = (ip: string) => new Request("http://x/api", { headers: { "x-forwarded-for": `${ip}, 10.0.0.1` } });

async function rateLimitError(p: Promise<unknown>): Promise<ApiError> {
  const err = await p.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(ApiError);
  expect((err as ApiError).code).toBe("rate_limited");
  return err as ApiError;
}

beforeEach(() => {
  hits.clear();
  timeout = false;
});

describe("rate limits", () => {
  it("takes the client IP from proxy headers", () => {
    expect(getClientIp(req("1.2.3.4"))).toBe("1.2.3.4");
    expect(getClientIp(new Request("http://x", { headers: { "x-real-ip": "5.6.7.8" } }))).toBe("5.6.7.8");
    expect(getClientIp(new Request("http://x"))).toBe("unknown");
  });

  it("allows 20 requests per IP per minute, then 429 with Retry-After", async () => {
    for (let i = 0; i < 20; i++) await limitIp(req("1.1.1.1"));
    const err = await rateLimitError(limitIp(req("1.1.1.1")));
    expect(Number(err.headers?.["Retry-After"])).toBeGreaterThan(0);
    await limitIp(req("2.2.2.2")); // other IPs unaffected
  });

  it("allows 10 requests per token per minute (11th → 429)", async () => {
    const big = { ...record, dailyRequestLimit: 200 };
    for (let i = 0; i < 10; i++) await limitToken(big);
    await rateLimitError(limitToken(big));
  });

  it("enforces the token's own daily limit and reports what is left", async () => {
    expect(await limitToken(record)).toEqual({ requestsRemainingToday: 2 });
    await limitToken(record);
    await limitToken(record);
    await rateLimitError(limitToken(record));
  });

  it("fails closed when Upstash times out", async () => {
    timeout = true;
    await rateLimitError(limitIp(req("4.4.4.4")));
    await rateLimitError(limitToken(record));
  });

  it("reads limits from env", async () => {
    vi.stubEnv("RATE_LIMIT_IP_PER_MINUTE", "1");
    await limitIp(req("3.3.3.3"));
    await rateLimitError(limitIp(req("3.3.3.3")));
    vi.unstubAllEnvs();
  });
});
