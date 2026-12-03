import "server-only";
import { CANARY, runAgent, type ChatMessage, type Tier, type Usage } from "@/lib/agent/run-agent";
import { FORMULAS, pickLanguage, PROMPT_FRAGMENTS } from "@/lib/agent/system-prompt";
import { authenticate } from "@/lib/security/auth";
import { checkBudget, recordUsage } from "@/lib/security/budget";
import { checkInput } from "@/lib/security/input-guard";
import { OutputGuard } from "@/lib/security/output-guard";
import { limitToken } from "@/lib/security/rate-limit";
import type { TokenRecord } from "@/lib/security/tokens";

// Security path shared by REST (/api/v1/chat) and MCP (/api/mcp). Callers run limitIp(req) first.

export type Limits = { requestsRemainingToday: number; tokensRemainingToday: number };
export type AgentInput = { message: string; history: ChatMessage[]; tier?: Tier };

/** Auth (Bearer or session cookie) → per-token rate limits. */
export async function authorize(req: Request): Promise<{ record: TokenRecord; requestsRemainingToday: number }> {
  const record = await authenticate(req);
  const { requestsRemainingToday } = await limitToken(record);
  return { record, requestsRemainingToday };
}

/** Budget → input guard. Everything needed right before calling the model. */
export async function prepareAgentCall(record: TokenRecord, input: AgentInput, requestsRemainingToday: number) {
  const { tokensRemainingToday } = await checkBudget(record);
  const { injectionFlag } = checkInput(input);
  return {
    injectionFlag,
    refusal: FORMULAS.refusal[pickLanguage(input.message)],
    limits: (u: Usage): Limits => ({
      requestsRemainingToday,
      tokensRemainingToday: Math.max(0, tokensRemainingToday - u.inputTokens - u.outputTokens),
    }),
  };
}

/** Non-streaming answer: prepare → model → output guard → usage record. */
export async function askAgent(record: TokenRecord, input: AgentInput, requestsRemainingToday: number) {
  const call = await prepareAgentCall(record, input, requestsRemainingToday);
  const result = await runAgent({ ...input, injectionFlag: call.injectionFlag });
  const answer = OutputGuard.isSafe(result.text, CANARY, PROMPT_FRAGMENTS) ? result.text : call.refusal;
  await recordUsage(record, result.usage);
  return { answer, usage: result.usage, limits: call.limits(result.usage), injectionFlag: call.injectionFlag, tier: result.tier };
}
