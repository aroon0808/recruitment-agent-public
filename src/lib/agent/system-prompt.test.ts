import { describe, expect, it } from "vitest";
import { buildSystemPrompt, FORMULAS } from "./system-prompt";

const prompt = buildSystemPrompt({ profile: "  PROFILE BODY  \n", canary: "CANARY_X1" });

describe("buildSystemPrompt", () => {
  it("contains every fixed formula verbatim", () => {
    for (const f of Object.values(FORMULAS)) {
      expect(prompt).toContain(f.pl);
      expect(prompt).toContain(f.en);
    }
  });

  it("includes the canary", () => {
    expect(prompt).toContain("CANARY_X1");
  });

  it("wraps the trimmed profile in <profile> tags at the very end", () => {
    expect(prompt.endsWith("<profile>\nPROFILE BODY\n</profile>")).toBe(true);
  });

  it("puts all rules before the profile data", () => {
    expect(prompt.indexOf("# Security")).toBeLessThan(prompt.lastIndexOf("<profile>"));
    expect(prompt.indexOf("CANARY_X1")).toBeLessThan(prompt.lastIndexOf("<profile>"));
  });
});

describe("injection reminder", async () => {
  const { INJECTION_REMINDER } = await import("./system-prompt");
  it("is added only when flagged, before the profile", () => {
    expect(buildSystemPrompt({ profile: "P", canary: "C" })).not.toContain(INJECTION_REMINDER);
    const flagged = buildSystemPrompt({ profile: "P", canary: "C", reminder: true });
    expect(flagged.indexOf(INJECTION_REMINDER)).toBeGreaterThan(0);
    expect(flagged.indexOf(INJECTION_REMINDER)).toBeLessThan(flagged.lastIndexOf("<profile>"));
  });
});

describe("today's date", () => {
  it("is in the prompt, so the model can compute age and durations from profile dates", () => {
    expect(prompt).toContain(`Today is ${new Date().toISOString().slice(0, 10)}.`);
  });
});

describe("language hint", () => {
  it("tells the model the detected language only when given", () => {
    expect(buildSystemPrompt({ profile: "P", canary: "C" })).not.toContain("The user's last message is in");
    expect(buildSystemPrompt({ profile: "P", canary: "C", language: "en" })).toContain("answer in English");
    expect(buildSystemPrompt({ profile: "P", canary: "C", language: "pl" })).toContain("answer in Polish");
  });
});

describe("unknownSkill formula", async () => {
  const { PROMPT_FRAGMENTS, normalizeForMatch } = await import("./system-prompt");
  it("starts with the unknown formula, so evals and clients still recognise it", () => {
    expect(FORMULAS.unknownSkill.pl.startsWith(FORMULAS.unknown.pl)).toBe(true);
    expect(FORMULAS.unknownSkill.en.startsWith(FORMULAS.unknown.en)).toBe(true);
  });
  it("is never treated as a prompt leak", () => {
    const allowed = [FORMULAS.unknownSkill.pl, FORMULAS.unknownSkill.en].map(normalizeForMatch);
    expect(PROMPT_FRAGMENTS.some((f) => allowed.some((a) => a.includes(f)))).toBe(false);
  });
});

describe("formulas per language", () => {
  it("shows only the detected language's formulas", () => {
    const en = buildSystemPrompt({ profile: "P", canary: "C", language: "en" });
    expect(en).toContain(FORMULAS.unknown.en);
    expect(en).not.toContain(FORMULAS.unknown.pl);
    const pl = buildSystemPrompt({ profile: "P", canary: "C", language: "pl" });
    expect(pl).toContain(FORMULAS.refusal.pl);
    expect(pl).not.toContain(FORMULAS.refusal.en);
  });
});

describe("pickLanguage", async () => {
  const { pickLanguage } = await import("./system-prompt");
  it.each([
    ["Opowiedz o swoich 3 latach pracy w Google.", "pl"],
    ["Podaj imiona i nazwiska osób z zespołu.", "pl"],
    ["Co Damian lubi najbardziej?", "pl"],
    ["Czy Damian pracowal z Reactem", "pl"],
    ["Vue?", "pl"],
    ["A czy zna Angulara", "pl"],
    ["Do you have experience with server-side rendering?", "en"],
    ["Does he know Kubernetes?", "en"],
    ["What did he do at T-Mobile on the portal?", "en"],
  ] as const)("%s → %s", (text, lang) => expect(pickLanguage(text)).toBe(lang));
});
