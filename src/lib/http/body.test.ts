import { describe, expect, it } from "vitest";
import { ApiError } from "./errors";
import { readJson } from "./body";

const req = (body: string, headers: Record<string, string> = {}) => new Request("http://x", { method: "POST", body, headers });
const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => (e as ApiError).code);

describe("readJson", () => {
  it("parses JSON within the limit", async () => {
    expect(await readJson(req('{"a":1}'), 100)).toEqual({ a: 1 });
  });
  it("rejects bodies over the limit with 413", async () => {
    expect(await code(readJson(req("x".repeat(101)), 100))).toBe("input_too_long");
    expect(await code(readJson(req("{}", { "content-length": "999999" }), 100))).toBe("input_too_long");
  });
  it("rejects non-JSON with 400", async () => {
    expect(await code(readJson(req("nope"), 100))).toBe("invalid_request");
  });
});
