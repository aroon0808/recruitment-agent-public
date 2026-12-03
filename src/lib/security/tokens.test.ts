import { beforeEach, describe, expect, it } from "vitest";
import { memoryStore } from "@/test/memory-store";
import { createToken, findByToken, isActive, listTokens, revokeToken, safeEqual } from "./tokens";

const PEPPER = "p".repeat(32);
let store: ReturnType<typeof memoryStore>;

beforeEach(() => {
  store = memoryStore();
});

describe("tokens", () => {
  it("creates rk_ + 32 bytes base64url and stores only its HMAC", async () => {
    const { token, record } = await createToken(store, { label: "t", days: 1 }, PEPPER);
    expect(token).toMatch(/^rk_[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify([...store.data.entries()].map(([k, v]) => [k, v instanceof Set ? [...v] : v]))).not.toContain(
      token.slice(3),
    );
    expect(store.data.has(`token:${record.id}`)).toBe(true);
  });

  it("finds a valid token and rejects wrong or malformed ones", async () => {
    const { token, record } = await createToken(store, { label: "t", days: 1 }, PEPPER);
    expect((await findByToken(store, token, PEPPER))?.id).toBe(record.id);
    expect(await findByToken(store, `rk_${"A".repeat(43)}`, PEPPER)).toBeNull();
    expect(await findByToken(store, "garbage", PEPPER)).toBeNull();
    expect(await findByToken(store, token, "q".repeat(32))).toBeNull(); // different pepper
  });

  it("isActive is false when expired or revoked", async () => {
    const { record } = await createToken(store, { label: "t", days: 1 }, PEPPER);
    expect(isActive(record)).toBe(true);
    expect(isActive(record, Date.parse(record.expiresAt) + 1)).toBe(false);
    expect(isActive({ ...record, revoked: true })).toBe(false);
  });

  it("lists and revokes by id", async () => {
    const { record } = await createToken(store, { label: "a", days: 1 }, PEPPER);
    await createToken(store, { label: "b", days: 1 }, PEPPER);
    expect((await listTokens(store)).map((r) => r.label).sort()).toEqual(["a", "b"]);
    expect(await revokeToken(store, record.id)).toBe(true);
    expect(await revokeToken(store, "nope")).toBe(false);
    expect((await listTokens(store)).find((r) => r.id === record.id)?.revoked).toBe(true);
  });

  it("safeEqual compares in constant time and handles length mismatch", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});
