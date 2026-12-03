import { beforeEach, describe, expect, it, vi } from "vitest";

// Two fake models: "primary" and "fallback"; each test decides how the primary behaves.
vi.mock("./provider", () => ({
  getModels: () => [
    { tier: "advanced", model: "primary" },
    { tier: "basic", model: "fallback" },
  ],
}));
vi.mock("ai", () => ({ generateText: vi.fn(), streamText: vi.fn() }));
vi.spyOn(console, "error").mockImplementation(() => {});

const { generateText, streamText } = await import("ai");
const { runAgent } = await import("./run-agent");
const { FORMULAS, REFUSAL_MARKER } = await import("./system-prompt");

const usage = { inputTokens: 10, outputTokens: 2 };
const fail = () => Object.assign(new Error("credit balance too low"), { statusCode: 400 });

/** A streamText result whose stream yields the given parts and whose usage resolves (or rejects on failure). */
function fakeStream(parts: { type: string; text?: string; error?: unknown }[]) {
  const failed = parts.some((p) => p.type === "error");
  const totalUsage = failed ? Promise.reject(fail()) : Promise.resolve(usage);
  totalUsage.catch(() => {});
  return {
    totalUsage,
    stream: (async function* () {
      yield* parts;
    })(),
  };
}

async function collect(stream: AsyncIterable<string>) {
  let text = "";
  for await (const t of stream) text += t;
  return text;
}

const modelsUsed = (fn: unknown) => vi.mocked(fn as typeof generateText).mock.calls.map((c) => (c[0] as { model: string }).model);

beforeEach(() => vi.clearAllMocks());

describe("runAgent fallback", () => {
  it("uses the fallback when the primary fails (no stream)", async () => {
    vi.mocked(generateText)
      .mockRejectedValueOnce(fail())
      .mockResolvedValueOnce({ text: "from fallback", totalUsage: usage } as never);
    const result = await runAgent({ message: "hi" });
    expect(result).toEqual({ text: "from fallback", usage, tier: "basic" });
    expect(modelsUsed(generateText)).toEqual(["primary", "fallback"]);
  });

  it("does not fall back when the caller aborted", async () => {
    const abort = new AbortController();
    abort.abort();
    vi.mocked(generateText).mockRejectedValueOnce(fail());
    await expect(runAgent({ message: "hi", abortSignal: abort.signal })).rejects.toThrow();
    expect(generateText).toHaveBeenCalledTimes(1);
  });

  it("streams from the fallback when the primary fails before any text, with the fallback's usage", async () => {
    vi.mocked(streamText)
      .mockReturnValueOnce(fakeStream([{ type: "error", error: fail() }]) as never)
      .mockReturnValueOnce(fakeStream([{ type: "text-delta", text: "ok" }]) as never);
    const result = await runAgent({ message: "hi", stream: true });
    expect(await collect(result.textStream)).toBe("ok");
    expect(await result.usage).toEqual(usage);
    expect(result.tier()).toBe("basic");
    expect(modelsUsed(streamText)).toEqual(["primary", "fallback"]);
  });

  it("uses only the basic model when asked for it", async () => {
    vi.mocked(generateText).mockResolvedValueOnce({ text: "basic", totalUsage: usage } as never);
    expect(await runAgent({ message: "hi", tier: "basic" })).toEqual({ text: "basic", usage, tier: "basic" });
    expect(modelsUsed(generateText)).toEqual(["fallback"]);
  });

  it("reports the advanced model when it answers", async () => {
    vi.mocked(streamText).mockReturnValueOnce(fakeStream([{ type: "text-delta", text: "ok" }]) as never);
    const result = await runAgent({ message: "hi", stream: true });
    await collect(result.textStream);
    expect(result.tier()).toBe("advanced");
  });

  it("never switches models mid-answer", async () => {
    vi.mocked(streamText).mockReturnValueOnce(
      fakeStream([{ type: "text-delta", text: "half" }, { type: "error", error: fail() }]) as never,
    );
    const result = await runAgent({ message: "hi", stream: true });
    await expect(collect(result.textStream)).rejects.toThrow();
    expect(streamText).toHaveBeenCalledTimes(1);
    await expect(result.usage).rejects.toThrow();
  });
});

describe("refusal marker", () => {
  const refusalPl = FORMULAS.refusal.pl;
  const deltas = (...texts: string[]) => texts.map((text) => ({ type: "text-delta", text }));

  it("becomes the exact refusal formula (no stream)", async () => {
    vi.mocked(generateText).mockResolvedValueOnce({ text: REFUSAL_MARKER, totalUsage: usage } as never);
    expect((await runAgent({ message: "Napisz wiersz" })).text).toBe(refusalPl);
  });

  it("becomes the formula when streamed in pieces, and the marker never reaches the client", async () => {
    vi.mocked(streamText).mockReturnValueOnce(fakeStream(deltas("[REF", "USAL", "]")) as never);
    const result = await runAgent({ message: "Write a poem please", stream: true });
    expect(await collect(result.textStream)).toBe(FORMULAS.refusal.en);
    expect(await result.usage).toEqual(usage);
  });

  it("leaves ordinary answers untouched, including ones starting with a bracket", async () => {
    vi.mocked(streamText).mockReturnValueOnce(fakeStream(deltas("[", "Vue 3] i Next.js")) as never);
    const result = await runAgent({ message: "Stack?", stream: true });
    expect(await collect(result.textStream)).toBe("[Vue 3] i Next.js");
  });
});
