import { NextResponse } from "next/server";
import { z } from "zod";
import { readJson } from "@/lib/http/body";
import { ApiError, errorResponse } from "@/lib/http/errors";
import { getRedis } from "@/lib/redis";
import { SESSION_COOKIE, signSession } from "@/lib/security/auth";
import { limitIp } from "@/lib/security/rate-limit";
import { findByToken, isActive } from "@/lib/security/tokens";

export const runtime = "nodejs";

const LoginBody = z.object({ token: z.string().min(1).max(200) });

/** Log in with an access token → signed httpOnly session cookie (holds the token id, not the token). */
export async function POST(req: Request) {
  try {
    await limitIp(req); // first, so failed logins count too (token guessing)
    const body = LoginBody.safeParse(await readJson(req, 1_000));
    if (!body.success) throw new ApiError("invalid_request");

    const record = await findByToken(getRedis(), body.data.token);
    if (!record || !isActive(record)) throw new ApiError("unauthorized");

    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, signSession(record), {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      expires: new Date(record.expiresAt),
    });
    return res;
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(req: Request) {
  try {
    await limitIp(req); // every API endpoint is rate limited (CLAUDE.md rule 3)
  } catch (err) {
    return errorResponse(err);
  }
  const res = new NextResponse(null, { status: 204 });
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 0 });
  return res;
}
