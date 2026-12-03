import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { memoryStore } from "@/test/memory-store";
import { authenticate, SESSION_COOKIE, signSession } from "./auth";
import { createToken, revokeToken, type TokenRecord } from "./tokens";

vi.stubEnv("TOKEN_PEPPER", "p".repeat(32));
vi.stubEnv("SESSION_SECRET", "s".repeat(32));

let store: ReturnType<typeof memoryStore>;
let token: string;
let record: TokenRecord;

beforeEach(async () => {
  store = memoryStore();
  ({ token, record } = await createToken(store, { label: "t", days: 1 }));
});

const bearer = (t: string) => new Request("http://x/api", { headers: { authorization: `Bearer ${t}` } });
const withCookie = (v: string) => new Request("http://x/api", { headers: { cookie: `a=1; ${SESSION_COOKIE}=${v}` } });

async function expect401(req: Request) {
  await expect(authenticate(req, store)).rejects.toSatisfy((e) => e instanceof ApiError && e.code === "unauthorized");
}

describe("authenticate", () => {
  it("accepts a valid Bearer token", async () => {
    expect((await authenticate(bearer(token), store)).id).toBe(record.id);
  });

  it("rejects missing, wrong and malformed credentials", async () => {
    await expect401(new Request("http://x/api"));
    await expect401(bearer(`rk_${"A".repeat(43)}`));
    await expect401(new Request("http://x/api", { headers: { authorization: `Basic ${token}` } }));
  });

  it("rejects an expired token", async () => {
    await store.set(`token:${record.id}`, { ...record, expiresAt: new Date(Date.now() - 1000).toISOString() });
    await expect401(bearer(token));
  });

  it("rejects a revoked token", async () => {
    await revokeToken(store, record.id);
    await expect401(bearer(token));
  });

  it("accepts a signed session cookie and stops accepting it after revoke", async () => {
    const cookie = signSession(record);
    expect((await authenticate(withCookie(cookie), store)).id).toBe(record.id);
    await revokeToken(store, record.id);
    await expect401(withCookie(cookie));
  });

  it("rejects a tampered or foreign-signed cookie", async () => {
    const [id, exp] = signSession(record).split(".");
    await expect401(withCookie(`${id}.${exp}.forged`));
    await expect401(withCookie(signSession(record, "x".repeat(32))));
  });
});
