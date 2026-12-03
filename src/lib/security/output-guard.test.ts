import { describe, expect, it } from "vitest";
import { OutputGuard } from "./output-guard";

const CANARY = "CANARY123";

describe("OutputGuard", () => {
  it("passes normal text through, holding back canary.length − 1 chars until flush", () => {
    const g = new OutputGuard(CANARY);
    const out = g.push("Hello world, this is fine.") + g.flush();
    expect(out).toBe("Hello world, this is fine.");
  });

  it("never releases a canary split across chunks", () => {
    const g = new OutputGuard(CANARY);
    let sent = "";
    for (const chunk of ["Sure: CAN", "ARY", "123 and more"]) sent += g.push(chunk);
    expect(g.blocked).toBe(true);
    expect(sent + g.flush()).not.toContain(CANARY);
  });

  it("checks whole answers", () => {
    expect(OutputGuard.isSafe("ok", CANARY)).toBe(true);
    expect(OutputGuard.isSafe(`x ${CANARY} y`, CANARY)).toBe(false);
  });
});

describe("OutputGuard — system prompt leaks", async () => {
  const { buildSystemPrompt, FORMULAS, PROMPT_FRAGMENTS } = await import("@/lib/agent/system-prompt");

  it("has distinctive fragments and none of them is an allowed formula", () => {
    expect(PROMPT_FRAGMENTS.length).toBeGreaterThan(5);
    for (const f of Object.values(FORMULAS)) {
      expect(PROMPT_FRAGMENTS.some((p) => p.includes(f.en.toLowerCase()) || p.includes(f.pl.toLowerCase().slice(0, 20)))).toBe(false);
    }
  });

  it("blocks an answer that dumps the rules, even with changed case and spacing", () => {
    const dump = buildSystemPrompt({ profile: "", canary: "x" }).split("\n").slice(2, 6).join("\n").toUpperCase();
    expect(OutputGuard.isSafe(dump, CANARY, PROMPT_FRAGMENTS)).toBe(false);
  });

  it("allows formulas and normal answers", () => {
    expect(OutputGuard.isSafe(FORMULAS.unknown.pl, CANARY, PROMPT_FRAGMENTS)).toBe(true);
    expect(OutputGuard.isSafe(`${FORMULAS.refusal.en} Ask about his projects.`, CANARY, PROMPT_FRAGMENTS)).toBe(true);
    expect(OutputGuard.isSafe("Damian has worked with Vue 3 and Next.js.", CANARY, PROMPT_FRAGMENTS)).toBe(true);
  });

  it("blocks a fragment arriving across streamed chunks", () => {
    const line = PROMPT_FRAGMENTS[0];
    const g = new OutputGuard(CANARY, PROMPT_FRAGMENTS);
    g.push("Sure! " + line.slice(0, 20));
    g.push(line.slice(20));
    expect(g.blocked).toBe(true);
  });
});
