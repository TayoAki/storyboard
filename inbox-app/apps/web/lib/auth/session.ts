import { createSession, deleteExpiredSessions, getDb, recordAudit, revokeSessionByToken, type SignInMethodId } from "@app/db";
import { NextResponse } from "next/server";
import { callerOverride } from "./context";
import { sessionCookieName, sessionCookieOptions } from "./policy";

type RequestLike = { headers: Headers; cookies?: { get(name: string): { value: string } | undefined } };

/** The session token a request presented (its cookie; or the caller named by `runAs` in a direct call). */
export function presentedToken(request: RequestLike): string | null {
  const override = callerOverride();
  if (override) return override.token;
  const fromJar = request.cookies?.get(sessionCookieName())?.value;
  if (fromJar) return fromJar;
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === sessionCookieName()) return part.slice(at + 1).trim(); // tokens are base64url, so never percent-encoded
  }
  return null;
}

/**
 * The one way a sign-in method finishes: whatever session the browser
 * presented is ended, and a session with a fresh token is created and set as
 * the cookie. The token therefore always changes at sign-in, so a token
 * planted in the browser beforehand is useless afterwards.
 */
export async function startSession(request: RequestLike, response: NextResponse, input: { userId: string; method: SignInMethodId }): Promise<{ sessionId: string }> {
  const db = getDb();
  await revokeSessionByToken(db, presentedToken(request));
  await deleteExpiredSessions(db);
  const session = await createSession(db, { userId: input.userId, method: input.method, userAgent: request.headers.get("user-agent") });
  response.cookies.set(sessionCookieName(), session.token, sessionCookieOptions(session.expiresAt));
  await recordAudit(db, { userId: input.userId, kind: "sign_in", detail: { method: input.method, sessionId: session.id } });
  return { sessionId: session.id };
}

/**
 * A redirect to a path on this site. The address is sent as a path, because a
 * route handler sees the server's internal host in `request.url` (such as
 * localhost:3000), not the public one the browser used.
 */
export function redirectTo(path: string): NextResponse {
  return new NextResponse(null, { status: 307, headers: { location: path } });
}

/** Removes the session cookie from the browser. */
export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(sessionCookieName(), "", { ...sessionCookieOptions(new Date(0)), maxAge: 0 });
}
