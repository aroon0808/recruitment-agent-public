import { describe, expect, it } from "vitest";
import { getModels } from "./provider";

const GOOGLE = { LLM_PROVIDER: "google", LLM_MODEL: "m", GOOGLE_GENERATIVE_AI_API_KEY: "k" };

describe("getModels", () => {
  it("rejects a missing or unknown provider", () => {
    expect(() => getModels({})).toThrow(/LLM_PROVIDER/);
    expect(() => getModels({ LLM_PROVIDER: "openai", LLM_MODEL: "x" })).toThrow(/LLM_PROVIDER/);
  });

  it("requires a model and the provider's API key", () => {
    expect(() => getModels({ LLM_PROVIDER: "google" })).toThrow(/LLM_MODEL/);
    expect(() => getModels({ LLM_PROVIDER: "anthropic", LLM_MODEL: "m" })).toThrow(/ANTHROPIC_API_KEY/);
  });

  it("returns only the primary model when no fallback is set; temperature only for Gemini", () => {
    const models = getModels(GOOGLE);
    expect(models).toHaveLength(1);
    expect(models[0].temperature).toBe(0.2);
    expect(getModels({ LLM_PROVIDER: "anthropic", LLM_MODEL: "m", ANTHROPIC_API_KEY: "k" })[0].temperature).toBeUndefined();
  });

  it("turns Claude thinking off, so it can't use up the answer's token cap", () => {
    const [claude] = getModels({ LLM_PROVIDER: "anthropic", LLM_MODEL: "m", ANTHROPIC_API_KEY: "k" });
    expect(claude.providerOptions).toEqual({ anthropic: { thinking: { type: "disabled" } } });
  });

  it("adds a validated fallback model", () => {
    const env = { ...GOOGLE, LLM_FALLBACK_PROVIDER: "anthropic", LLM_FALLBACK_MODEL: "c" };
    expect(() => getModels(env)).toThrow(/ANTHROPIC_API_KEY.*LLM_FALLBACK_PROVIDER/);
    expect(getModels({ ...env, ANTHROPIC_API_KEY: "k" })).toHaveLength(2);
    expect(() => getModels({ ...GOOGLE, LLM_FALLBACK_MODEL: "c" })).toThrow(/LLM_FALLBACK_PROVIDER/);
  });
});
