import { z } from "zod";
import { CANARY, runAgent, type ChatMessage, type Tier, type Usage } from "@/lib/agent/run-agent";
import { PROMPT_FRAGMENTS } from "@/lib/agent/system-prompt";
import { ApiError, errorResponse, ERROR_CODES } from "@/lib/http/errors";
import { readJson } from "@/lib/http/body";
import { logRequest } from "@/lib/http/log";
import { askAgent, authorize, prepareAgentCall, type Limits } from "@/lib/pipeline";
import { recordUsage } from "@/lib/security/budget";
import { OutputGuard } from "@/lib/security/output-guard";
import { limitIp } from "@/lib/security/rate-limit";
import type { TokenRecord } from "@/lib/security/tokens";

export const runtime = "nodejs";
export const maxDuration = 60;

const ENDPOINT = "POST /api/v1/chat";
const LIMITS = { message: 2000, historyItems: 10, historyContent: 4000, bodyChars: 200_000 };

const Body = z.object({
  message: z.string().min(1),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string() })).default([]),
  stream: z.boolean().default(false),
  model: z.enum(["advanced", "basic"]).default("advanced"),
});
type ChatInput = { message: string; history: ChatMessage[]; stream: boolean; tier: Tier };

/** Shape errors → 400, size errors → 413. */
async function parseBody(req: Request): Promise<ChatInput> {
  const parsed = Body.safeParse(await readJson(req, LIMITS.bodyChars));
  if (!parsed.success) throw new ApiError("invalid_request");
  const { message, history, model } = parsed.data;
  if (
    message.length > LIMITS.message ||
    history.length > LIMITS.historyItems ||
    history.some((m) => m.content.length > LIMITS.historyContent)
  ) {
    throw new ApiError("input_too_long");
  }
  return { message, history, stream: parsed.data.stream, tier: model };
}

export async function POST(req: Request) {
  const started = Date.now();
  let record: TokenRecord | undefined;
  let injectionFlag = false;
  try {
    // Order matters (ARCHITECTURE.md): IP limit first so failed auth counts, cheap validation before Redis lookups.
    await limitIp(req);
    const input = await parseBody(req);
    const auth = await authorize(req);
    record = auth.record;

    if (input.stream) {
      const call = await prepareAgentCall(record, input, auth.requestsRemainingToday);
      injectionFlag = call.injectionFlag;
      return await streamResponse({ input, record, ...call, started });
    }

    const result = await askAgent(record, input, auth.requestsRemainingToday);
    injectionFlag = result.injectionFlag;
    logRequest({ endpoint: ENDPOINT, status: 200, ms: Date.now() - started, tokenId: record.id, injectionFlag, model: result.tier, ...result.usage });
    return Response.json({ answer: result.answer, usage: result.usage, limits: result.limits, model: result.tier });
  } catch (err) {
    const res = errorResponse(err);
    logRequest({ endpoint: ENDPOINT, status: res.status, ms: Date.now() - started, tokenId: record?.id, injectionFlag });
    return res;
  }
}

/** SSE: `delta` {text} … then `done` {usage, limits, model}, or `error` {error:{code,message}} — after which the client discards the text. */
async function streamResponse(ctx: {
  input: ChatInput;
  record: TokenRecord;
  injectionFlag: boolean;
  refusal: string;
  limits: (u: Usage) => Limits;
  started: number;
}): Promise<Response> {
  const { input, record, refusal, started } = ctx;
  const abort = new AbortController();
  // Started before the Response so configuration errors still become a normal 500.
  const result = await runAgent({
    message: input.message,
    history: input.history,
    injectionFlag: ctx.injectionFlag,
    stream: true,
    abortSignal: abort.signal,
    tier: input.tier,
  });
  const encoder = new TextEncoder();
  let closed = false;

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        if (!closed) controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      let streamError: string | undefined;
      let usage: Usage | undefined;
      try {
        const guard = new OutputGuard(CANARY, PROMPT_FRAGMENTS);
        for await (const chunk of result.textStream) {
          const safe = guard.push(chunk);
          if (guard.blocked) break;
          if (safe) send("delta", { text: safe });
        }
        if (guard.blocked) {
          abort.abort(); // stop generating (and paying for) the rest
          streamError = "output_blocked";
          send("error", { error: { code: streamError, message: refusal } });
        } else {
          const tail = guard.flush();
          if (tail) send("delta", { text: tail });
          usage = await result.usage;
          await recordUsage(record, usage);
          send("done", { usage, limits: ctx.limits(usage), model: result.tier() });
        }
      } catch {
        streamError = "internal_error";
        send("error", { error: { code: streamError, message: ERROR_CODES.internal_error.message } });
      } finally {
        logRequest({
          endpoint: ENDPOINT,
          status: 200,
          ms: Date.now() - started,
          tokenId: record.id,
          injectionFlag: ctx.injectionFlag,
          streamError,
          model: result.tier(),
          ...usage,
        });
        if (!closed) controller.close();
        closed = true;
      }
    },
    cancel() {
      closed = true;
      abort.abort(); // client went away
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
