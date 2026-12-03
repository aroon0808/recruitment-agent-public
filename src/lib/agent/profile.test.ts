import { describe, expect, it } from "vitest";
import { extractSummary, getSummary, loadProfile } from "./profile";

describe("profile", () => {
  it("loads the fixture profile in tests", async () => {
    expect(await loadProfile()).toContain("FIKCYJNY");
  });

  it("returns the summary section without author notes or other sections", async () => {
    const summary = await getSummary();
    expect(summary.startsWith("Damian Testowy jest fikcyjnym")).toBe(true);
    expect(summary).not.toContain(">");
    expect(summary).not.toContain("## Doświadczenie");
  });

  it("handles the summary as the last section", () => {
    expect(extractSummary("# T\n## Podsumowanie\n> note\nBody.\n")).toBe("Body.");
  });

  it("throws when the summary section is missing", () => {
    expect(() => extractSummary("# T\n## Inne\nx")).toThrow();
  });
});
