// No server-only: scripts/token.ts (CLI) uses this module too.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Store } from "@/lib/redis";

export type TokenRecord = {
  id: string;
  label: string;
  createdAt: string; // ISO
  expiresAt: string; // ISO
  revoked: boolean;
  dailyRequestLimit: number;
  dailyTokenLimit: number;
};

export const DEFAULT_DAILY_REQUEST_LIMIT = 200;
// ~7k tokens per question (whole profile in context) → ~140 questions a day.
export const DEFAULT_DAILY_TOKEN_LIMIT = 1_000_000;

const TOKEN_PATTERN = /^rk_[A-Za-z0-9_-]{43}$/; // rk_ + 32 bytes base64url

const keys = {
  record: (id: string) => `token:${id}`,
  hash: (hmac: string) => `tokenhash:${hmac}`,
  all: "tokens",
};

export function requireSecret(name: "TOKEN_PEPPER" | "SESSION_SECRET"): string {
  const value = process.env[name];
  if (!value || value.length < 32) throw new Error(`${name} must be set to at least 32 characters`);
  return value;
}

export const hmac = (secret: string, data: string) => createHmac("sha256", secret).update(data).digest("base64url");

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function isActive(record: TokenRecord, now = Date.now()): boolean {
  return !record.revoked && Date.parse(record.expiresAt) > now;
}

export async function createToken(
  store: Store,
  opts: { label: string; days: number; dailyRequestLimit?: number; dailyTokenLimit?: number },
  pepper = requireSecret("TOKEN_PEPPER"),
): Promise<{ token: string; record: TokenRecord }> {
  const token = `rk_${randomBytes(32).toString("base64url")}`;
  const now = Date.now();
  const record: TokenRecord = {
    id: randomBytes(8).toString("hex"),
    label: opts.label,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + opts.days * 86_400_000).toISOString(),
    revoked: false,
    dailyRequestLimit: opts.dailyRequestLimit ?? DEFAULT_DAILY_REQUEST_LIMIT,
    dailyTokenLimit: opts.dailyTokenLimit ?? DEFAULT_DAILY_TOKEN_LIMIT,
  };
  await store.set(keys.record(record.id), record);
  await store.set(keys.hash(hmac(pepper, token)), record.id);
  await store.sadd(keys.all, record.id);
  return { token, record };
}

export async function getRecord(store: Store, id: string): Promise<TokenRecord | null> {
  return store.get<TokenRecord>(keys.record(id));
}

/** Raw token → record (active or not). Redis keeps only the HMAC, so a Redis leak reveals no tokens. */
export async function findByToken(
  store: Store,
  token: string,
  pepper = requireSecret("TOKEN_PEPPER"),
): Promise<TokenRecord | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const id = await store.get<string>(keys.hash(hmac(pepper, token)));
  return id ? getRecord(store, id) : null;
}

export async function listTokens(store: Store): Promise<TokenRecord[]> {
  const ids = await store.smembers(keys.all);
  const records = await Promise.all(ids.map((id) => getRecord(store, id)));
  return records.filter((r): r is TokenRecord => r !== null);
}

export async function revokeToken(store: Store, id: string): Promise<boolean> {
  const record = await getRecord(store, id);
  if (!record) return false;
  await store.set(keys.record(id), { ...record, revoked: true });
  return true;
}
