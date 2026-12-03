import "server-only";
import type { LanguageModel, generateText } from "ai";
import { google } from "@ai-sdk/google";
import { anthropic } from "@ai-sdk/anthropic";

type ProviderOptions = Parameters<typeof generateText>[0]["providerOptions"];

const API_KEY_ENV = {
  google: "GOOGLE_GENERATIVE_AI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
} as const;

type Env = Record<string, string | undefined>;
/** "advanced" = LLM_* (primary), "basic" = LLM_FALLBACK_*. */
export type Tier = "advanced" | "basic";
export type Llm = { tier: Tier; model: LanguageModel; temperature?: number; providerOptions?: ProviderOptions };

function build(env: Env, prefix: "LLM" | "LLM_FALLBACK"): Llm {
  const tier = prefix === "LLM" ? "advanced" : "basic";
  const provider = env[`${prefix}_PROVIDER`];
  const model = env[`${prefix}_MODEL`];
  if (provider !== "google" && provider !== "anthropic") {
    throw new Error(`${prefix}_PROVIDER must be "google" or "anthropic", got: ${provider ?? "(unset)"}`);
  }
  if (!model) throw new Error(`${prefix}_MODEL is not set`);
  if (!env[API_KEY_ENV[provider]]) {
    throw new Error(`${API_KEY_ENV[provider]} is not set (required for ${prefix}_PROVIDER=${provider})`);
  }
  // Current Claude models reject a non-default temperature (400), so only Gemini gets one.
  if (provider === "google") return { tier, model: google(model), temperature: 0.2 };
  // Claude Haiku 5.5 thinks by default and thinking counts toward maxOutputTokens: hidden reasoning used up
  // the 600-token cap and answers came out cut or empty. A CV lookup needs no reasoning step.
  return { tier, model: anthropic(model), providerOptions: { anthropic: { thinking: { type: "disabled" } } } };
}

/** Primary model, then the optional fallback (LLM_FALLBACK_*) used when the primary fails, e.g. out of credits. */
export function getModels(env: Env = process.env): Llm[] {
  const primary = build(env, "LLM");
  return env.LLM_FALLBACK_PROVIDER || env.LLM_FALLBACK_MODEL ? [primary, build(env, "LLM_FALLBACK")] : [primary];
}
