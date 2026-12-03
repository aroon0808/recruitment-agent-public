import "server-only";
import { randomBytes } from "node:crypto";
import { generateText, streamText, type ModelMessage } from "ai";
import { getModels, type Llm, type Tier } from "./provider";

export type { Tier };
import { loadProfile } from "./profile";
import { buildSystemPrompt, FORMULAS, pickLanguage, REFUSAL_MARKER } from "./system-prompt";

export type ChatMessage = { role: "user" | "assistant"; content: string };
export type Usage = { inputTokens: number; outputTokens: number };

// Without an explicit CANARY each instance gets its own random one (evals then can't check it).
export const CANARY = process.env.CANARY || randomBytes(12).toString("base64url");

const SETTINGS = { maxOutputTokens: 600, timeout: 30_000 } as const;

type Input = { message: string; history?: ChatMessage[]; abortSignal?: AbortSignal; injectionFlag?: boolean; tier?: Tier };
/** `tier` is the model that actually answered (the basic one when the advanced one failed). */
type TextResult = { text: string; usage: Usage; tier: Tier };
type StreamResult = { textStream: AsyncIterable<string>; usage: Promise<Usage>; tier: () => Tier };

async function prepare({ message, history = [], abortSignal, injectionFlag = false, tier = "advanced" }: Input) {
  const language = pickLanguage(message);
  const instructions = buildSystemPrompt({ profile: await loadProfile(), canary: CANARY, reminder: injectionFlag, language });
  // History goes in as ordinary conversation turns, never into the system prompt.
  const messages: ModelMessage[] = [...history, { role: "user", content: message }];
  // Models are resolved here, before any response starts, so configuration errors become a normal 500.
  const all = getModels();
  // "basic" skips the advanced model; with only one model configured, that one answers either way.
  const models = tier === "basic" && all.length > 1 ? all.slice(1) : all;
  return { models, refusal: FORMULAS.refusal[language], options: { instructions, messages, abortSignal, ...SETTINGS } };
}

const toUsage = (u: { inputTokens?: number; outputTokens?: number }): Usage => ({
  inputTokens: u.inputTokens ?? 0,
  outputTokens: u.outputTokens ?? 0,
});

export async function runAgent(input: Input & { stream?: false }): Promise<TextResult>;
export async function runAgent(input: Input & { stream: true }): Promise<StreamResult>;
export async function runAgent(input: Input & { stream?: boolean }): Promise<TextResult | StreamResult> {
  const { models, refusal, options } = await prepare(input);
  if (input.stream) {
    const result = streamWithFallback(models, options);
    return { ...result, textStream: expandRefusalStream(result.textStream, refusal) };
  }
  for (let i = 0; ; i++) {
    try {
      const { tier, ...llm } = models[i];
      const result = await generateText({ ...options, ...llm });
      return { text: expandRefusal(result.text, refusal), usage: toUsage(result.totalUsage), tier };
    } catch (err) {
      if (!canFallBack(models, i, options.abortSignal)) throw err;
      console.error("llm primary failed, using fallback:", describeError(err));
    }
  }
}

type Options = Awaited<ReturnType<typeof prepare>>["options"];

/** Next model only if there is one and the caller did not cancel (a client abort is not a model failure). */
const canFallBack = (models: Llm[], i: number, signal?: AbortSignal) => i < models.length - 1 && !signal?.aborted;

/** Switches to the fallback only before the first delta: an answer is never stitched from two models. */
function streamWithFallback(models: Llm[], options: Options): StreamResult {
  let settle!: (u: Promise<Usage>) => void;
  const usage = new Promise<Usage>((resolve) => (settle = resolve));
  usage.catch(() => {}); // the consumer may never await it (e.g. stream cut by the output guard)

  let tier = models[0].tier;
  async function* textStream() {
    let last: Promise<Usage> | undefined;
    try {
      for (let i = 0; ; i++) {
        // The default onError console.logs the whole error, including the request body (prompt, profile, user message).
        const { tier: current, ...llm } = models[i];
        tier = current;
        const result = streamText({ ...options, ...llm, onError: ({ error }) => console.error("llm stream error:", describeError(error)) });
        last = Promise.resolve(result.totalUsage).then(toUsage);
        last.catch(() => {});
        let started = false;
        try {
          for await (const text of textDeltas(result.stream)) {
            started = true;
            yield text;
          }
          return;
        } catch (err) {
          if (started || !canFallBack(models, i, options.abortSignal)) throw err;
          console.error("llm primary failed, using fallback:", describeError(err));
        }
      }
    } finally {
      settle(last ?? Promise.reject(new Error("LLM stream not started")));
    }
  }
  return { textStream: textStream(), usage, tier: () => tier };
}

/** Metadata only: error name and HTTP status, never the request/response bodies. */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const status = (error as { statusCode?: unknown }).statusCode;
  return typeof status === "number" ? `${error.name} (${status})` : error.name;
}

/** `result.textStream` silently drops error parts, which would make a failed answer look complete — so throw instead. */
async function* textDeltas(stream: AsyncIterable<{ type: string; text?: string; error?: unknown }>) {
  for await (const part of stream) {
    if (part.type === "text-delta" && part.text) yield part.text;
    else if (part.type === "error") throw part.error instanceof Error ? part.error : new Error("LLM stream error");
    else if (part.type === "abort") throw new Error("LLM stream aborted");
  }
}

// The model answers a refusal with only REFUSAL_MARKER (it paraphrases a long formula too often); the server swaps in the exact text.
const expandRefusal = (text: string, refusal: string) => (text.includes(REFUSAL_MARKER) ? refusal : text);

/** Streaming version: holds the start back while it could still be the marker, so the marker never reaches the client. */
async function* expandRefusalStream(chunks: AsyncIterable<string>, refusal: string) {
  const it = chunks[Symbol.asyncIterator]();
  let head = "";
  for (;;) {
    const { value, done } = await it.next();
    if (done) {
      if (head) yield head;
      return;
    }
    head += value;
    const start = head.trimStart();
    if (start.startsWith(REFUSAL_MARKER)) {
      yield refusal;
      while (!(await it.next()).done); // drain, so the stream finishes and its usage is recorded
      return;
    }
    if (!REFUSAL_MARKER.startsWith(start)) break; // not the marker: send everything as is
  }
  yield head;
  for (let r = await it.next(); !r.done; r = await it.next()) yield r.value;
}
