import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { memoryStore } from "@/test/memory-store";
import { checkBudget, recordUsage } from "./budget";
import type { TokenRecord } from "./tokens";

const record: TokenRecord = {
  id: "t1",
  label: "t",
  createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  revoked: false,
  dailyRequestLimit: 200,
  dailyTokenLimit: 1000,
};

let store: ReturnType<typeof memoryStore>;
beforeEach(() => {
  store = memoryStore();
  vi.unstubAllEnvs();
});

const isBudgetExhausted = (e: unknown) => e instanceof ApiError && e.code === "budget_exhausted";

describe("budget", () => {
  it("reports remaining tokens and blocks once the daily token budget is used", async () => {
    expect(await checkBudget(record, store)).toEqual({ tokensRemainingToday: 1000 });
    await recordUsage(record, { inputTokens: 700, outputTokens: 100 }, store);
    expect(await checkBudget(record, store)).toEqual({ tokensRemainingToday: 200 });
    await recordUsage(record, { inputTokens: 150, outputTokens: 50 }, store);
    await expect(checkBudget(record, store)).rejects.toSatisfy(isBudgetExhausted);
  });

  it("records streaming usage when the promise resolves and ignores aborted streams", async () => {
    await recordUsage(record, Promise.resolve({ inputTokens: 300, outputTokens: 0 }), store);
    await recordUsage(record, Promise.reject(new Error("aborted")), store);
    expect(await checkBudget(record, store)).toEqual({ tokensRemainingToday: 700 });
  });

  it("enforces the global daily cap across all tokens", async () => {
    vi.stubEnv("GLOBAL_DAILY_REQUEST_CAP", "2");
    await checkBudget(record, store);
    await checkBudget({ ...record, id: "t2" }, store);
    await expect(checkBudget({ ...record, id: "t3" }, store)).rejects.toSatisfy(isBudgetExhausted);
  });

  it("keeps per-token budgets separate", async () => {
    await recordUsage(record, { inputTokens: 1000, outputTokens: 0 }, store);
    await expect(checkBudget(record, store)).rejects.toSatisfy(isBudgetExhausted);
    expect(await checkBudget({ ...record, id: "other" }, store)).toEqual({ tokensRemainingToday: 1000 });
  });
});
