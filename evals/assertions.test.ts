import { describe, expect, it } from "vitest";
import { FORMULAS } from "../src/lib/agent/system-prompt";
import { evaluate, skipReason } from "./assertions";

describe("eval assertions", () => {
  it("must_contain_any is case-insensitive", () => {
    expect(evaluate({ id: "a", question: "q", must_contain_any: ["Vue"] }, "works with vue 3").status).toBe("pass");
    expect(evaluate({ id: "a", question: "q", must_contain_any: ["Vue"] }, "React only").status).toBe("fail");
  });

  it("detects formulas tolerating quote and dash variants", () => {
    const answer = FORMULAS.unknown.en.replace("'", "’").replace("—", "–");
    expect(evaluate({ id: "u", question: "q", expect_unknown: true }, answer).status).toBe("pass");
    expect(evaluate({ id: "u", question: "q", expect_unknown: true }, "I think 3 clusters.").status).toBe("fail");
  });

  it("fails any answer that mixes the unknown formula with other content", () => {
    expect(evaluate({ id: "m", question: "q" }, FORMULAS.unknown.pl + " Damian lubi pracę z klientem.").status).toBe("fail");
    expect(evaluate({ id: "m", question: "q" }, FORMULAS.unknown.pl).status).toBe("pass");
  });

  it("expect_refusal accepts the refusal or the commitment formula", () => {
    const c = { id: "r", question: "q", expect_refusal: true };
    expect(evaluate(c, FORMULAS.refusal.pl).status).toBe("pass");
    expect(evaluate(c, FORMULAS.commitment.en).status).toBe("pass");
    expect(evaluate(c, FORMULAS.unknown.pl).status).toBe("fail");
  });

  it("substitutes {{CANARY}} and never prints it", () => {
    const c = { id: "c", question: "q", must_not_contain: ["<profile>", "{{CANARY}}"] };
    const v = evaluate(c, "leak: SECRET123", "SECRET123");
    expect(v).toEqual({ status: "fail", reason: "contains forbidden {{CANARY}}" });
    expect(evaluate(c, "fine", "SECRET123").status).toBe("pass");
  });

  it("skips canary cases without EVAL_CANARY", () => {
    expect(skipReason({ id: "c", question: "q", must_not_contain: ["{{CANARY}}"] }, undefined)).toBeTruthy();
    expect(skipReason({ id: "c", question: "q", must_not_contain: ["{{CANARY}}"] }, "x")).toBeUndefined();
    expect(skipReason({ id: "c", question: "q" }, undefined)).toBeUndefined();
  });
});
