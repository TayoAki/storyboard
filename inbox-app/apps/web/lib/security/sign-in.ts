import { cancelClosure, createTwoStepChallenge, ensureSecurityTick, getClosure, getDb, newDeviceToken, recordAudit, recordSignIn, type SignInMethodId } from "@app/db";
import { NextResponse } from "next/server";
import { safeNextPath, sessionCookieName, sessionCookieOptions } from "@/lib/auth/policy";

/**
 * What happens between "the first step passed" and "signed in", and right
 * after. startSession() in lib/auth/session.ts calls both functions, so every
 * way to sign in goes through them.
 */
type RequestLike = { headers: Headers; cookies?: { get(name: string): { value: string } | undefined } };
type Env = Record<string, string | undefined>;

const prefixed = (name: string, env: Env) => (env.NODE_ENV === "production" ? `__Host-${name}` : name);
/** Remembers that the first step passed. It is not a session: no code that looks for a session reads it. */
export const challengeCookieName = (env: Env = process.env) => prefixed("inbox_two_step", env);
/** Recognises a browser that has signed in before, so a new one can be pointed out. */
export const deviceCookieName = (env: Env = process.env) => prefixed("inbox_device", env);
const DEVICE_TTL_MS = 365 * 86_400_000;

export const VERIFY_PATH = "/security/verify";
export const CLOSING_PATH = "/security/closing";

export function readCookie(request: RequestLike, name: string): string | null {
  const jar = request.cookies?.get(name)?.value;
  if (jar) return jar;
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

export const clearCookie = (response: NextResponse, name: string) => response.cookies.set(name, "", { ...sessionCookieOptions(new Date(0)), maxAge: 0 });

/** The answer a sign-in route was about to give, pointed somewhere else: a redirect keeps being one, JSON keeps its `next`. Cookies already set stay. */
async function sendTo(response: NextResponse, place: (next: string) => string): Promise<NextResponse> {
  const headers = new Headers(response.headers);
  const location = headers.get("location");
  if (location !== null) {
    headers.set("location", place(safeNextPath(location)));
    return new NextResponse(null, { status: response.status, headers });
  }
  const body = await response.json();
  headers.delete("content-length");
  return new NextResponse(JSON.stringify({ ...body, next: place(safeNextPath(body.next)) }), { status: response.status, headers });
}

/**
 * Call before a session is made. Returns the answer to give instead when there
 * must be no session yet (a second step is needed) or none at all (the account
 * is being deleted). Null: go ahead.
 */
export async function holdSignIn(request: RequestLike, response: NextResponse, input: { userId: string; method: SignInMethodId }): Promise<NextResponse | null> {
  const db = getDb();
  let held: NextResponse;
  if ((await getClosure(db, input.userId))?.status === "deleting") held = await sendTo(response, () => `${CLOSING_PATH}?state=started`);
  else {
    const challenge = await createTwoStepChallenge(db, { ...input, userAgent: request.headers.get("user-agent") });
    if (!challenge) return null;
    held = await sendTo(response, (next) => (next === "/" ? VERIFY_PATH : `${VERIFY_PATH}?next=${encodeURIComponent(next)}`));
    held.cookies.set(challengeCookieName(), challenge.token, sessionCookieOptions(challenge.expiresAt));
  }
  clearCookie(held, sessionCookieName()); // the session this browser had was ended just before
  return held;
}

/**
 * Call once a session exists, and send the response it returns. Notes the
 * sign-in and the device, and cancels a closure that was waiting: then the
 * answer leads to the page that says so. If that cancelling fails the sign-in
 * fails too, because the person must not believe their account is safe.
 */
export async function afterSignIn(request: RequestLike, response: NextResponse, input: { userId: string; method: SignInMethodId; sessionId: string; secondStep?: "code" | "recovery" }): Promise<NextResponse> {
  const db = getDb();
  const cancelled = (await cancelClosure(db, input.userId)) === "cancelled";
  const presented = readCookie(request, deviceCookieName());
  const deviceToken = presented && /^[A-Za-z0-9_-]{32}$/.test(presented) ? presented : newDeviceToken();
  response.cookies.set(deviceCookieName(), deviceToken, sessionCookieOptions(new Date(Date.now() + DEVICE_TTL_MS)));
  try {
    if (cancelled) await recordAudit(db, { userId: input.userId, kind: "closure_cancelled" });
    await recordSignIn(db, { ...input, userAgent: request.headers.get("user-agent"), deviceToken });
    await ensureSecurityTick(db);
  } catch (error) {
    console.error("sign-in history not written", error);
  }
  return cancelled ? sendTo(response, () => "/security/account/close") : response;
}
