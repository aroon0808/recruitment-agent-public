import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { GET } = await import("./route");

it("documents the enforced request limits", async () => {
  const { info } = await GET().json();
  expect(info.description).toContain("10 requests/minute per token and 20 requests/minute per IP");
  expect(info.description).toContain("200 requests/day and 1,000,000 LLM tokens/day");
});
