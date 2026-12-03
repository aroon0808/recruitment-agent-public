import "server-only";
import { intEnv } from "@/lib/env";
import { ApiError } from "@/lib/http/errors";
import { getRedis, type Store } from "@/lib/redis";
import type { Usage } from "@/lib/agent/run-agent";
import type { TokenRecord } from "./tokens";

const TTL_SECONDS = 2 * 86_400; // daily counters outlive their UTC day, then disappear

const today = () => new Date().toISOString().slice(0, 10); // UTC day
const keys = {
  tokens: (id: string) => `budget:tokens:${id}:${today()}`,
  global: () => `budget:global:${today()}`,
};

/**
 * Before an LLM call: the token's daily LLM-token budget, then the global daily cap on LLM requests.
 * Usage is recorded after the call, so parallel requests can overshoot by ~maxOutputTokens each (accepted, see ARCHITECTURE.md).
 */
export async function checkBudget(record: TokenRecord, store: Store = getRedis()): Promise<{ tokensRemainingToday: number }> {
  const used = Number(await store.get(keys.tokens(record.id))) || 0;
  if (used >= record.dailyTokenLimit) throw new ApiError("budget_exhausted");

  const globalKey = keys.global();
  const globalCount = await store.incr(globalKey); // counted up front: the cap holds even under parallel requests
  await store.expire(globalKey, TTL_SECONDS);
  if (globalCount > intEnv("GLOBAL_DAILY_REQUEST_CAP", 1000)) throw new ApiError("budget_exhausted");

  return { tokensRemainingToday: record.dailyTokenLimit - used };
}

/** After the response. For streaming pass the usage promise; it resolves when the stream ends. */
export async function recordUsage(
  record: TokenRecord,
  usage: Usage | Promise<Usage>,
  store: Store = getRedis(),
): Promise<void> {
  let total: number;
  try {
    const u = await usage;
    total = u.inputTokens + u.outputTokens;
  } catch {
    return; // aborted stream has no usage; the per-request limits and global cap still bound the cost
  }
  if (total <= 0) return;
  const key = keys.tokens(record.id);
  await store.incrby(key, total);
  await store.expire(key, TTL_SECONDS);
}
