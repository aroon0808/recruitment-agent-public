import "server-only";
import { ApiError } from "@/lib/http/errors";
import { getRedis, type Store } from "@/lib/redis";
import { SESSION_COOKIE } from "./session-cookie";
import { findByToken, getRecord, hmac, isActive, requireSecret, safeEqual, type TokenRecord } from "./tokens";

export { SESSION_COOKIE } from "./session-cookie";

/** Cookie value: `<tokenId>.<expiresAtMs>.<signature>` — the token id, never the token itself. */
export function signSession(record: TokenRecord, secret = requireSecret("SESSION_SECRET")): string {
  const payload = `${record.id}.${Date.parse(record.expiresAt)}`;
  return `${payload}.${hmac(secret, payload)}`;
}

function verifySession(value: string, secret: string): string | null {
  const [id, exp, sig] = value.split(".");
  if (!id || !exp || !sig) return null;
  if (!safeEqual(sig, hmac(secret, `${id}.${exp}`))) return null;
  return Number(exp) > Date.now() ? id : null;
}

function readCookie(header: string | null, name: string): string | undefined {
  for (const part of header?.split(";") ?? []) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
}

/**
 * Bearer token or signed session cookie → active TokenRecord, else ApiError 401.
 * The record is read from Redis on every request, so revocation and expiry apply immediately, also to sessions.
 */
export async function authenticate(req: Request, store: Store = getRedis()): Promise<TokenRecord> {
  const authHeader = req.headers.get("authorization");
  let record: TokenRecord | null = null;

  if (authHeader) {
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader);
    record = match ? await findByToken(store, match[1]) : null;
  } else {
    const cookie = readCookie(req.headers.get("cookie"), SESSION_COOKIE);
    const id = cookie ? verifySession(cookie, requireSecret("SESSION_SECRET")) : null;
    record = id ? await getRecord(store, id) : null;
  }

  if (!record || !isActive(record)) throw new ApiError("unauthorized");
  return record;
}
