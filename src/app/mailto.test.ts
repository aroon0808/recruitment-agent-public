import { describe, expect, it } from "vitest";
import { FORMULAS } from "@/lib/agent/formulas";
import { mailtoLink, unknownLanguage } from "./mailto";

describe("unknownLanguage", () => {
  it("recognises the unknown formulas, also with a curly apostrophe", () => {
    expect(unknownLanguage(FORMULAS.unknownSkill.pl)).toBe("pl");
    expect(unknownLanguage(FORMULAS.unknown.en.replace("'", "’"))).toBe("en");
    expect(unknownLanguage(FORMULAS.unknown.pl)).toBe("pl");
    expect(unknownLanguage(FORMULAS.unknownSkill.en.replace("'", "’"))).toBe("en");
    expect(unknownLanguage(FORMULAS.refusal.pl)).toBeNull();
    expect(unknownLanguage("Damian zna Vue.")).toBeNull();
  });
});

describe("mailtoLink", () => {
  it("encodes the question so it cannot add headers or recipients", () => {
    const link = mailtoLink("d@example.com", "A&cc=x@evil.com?\nB", "pl");
    expect(link.startsWith("mailto:d@example.com?subject=")).toBe(true);
    expect(link).not.toContain("&cc=");
    expect(decodeURIComponent(link.split("&body=")[1])).toContain("„A&cc=x@evil.com?\nB”");
  });
});
