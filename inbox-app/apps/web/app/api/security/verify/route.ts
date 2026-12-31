import { dropTwoStepChallenge, getClosure, getDb, passTwoStepChallenge, recordAudit, recordRefusedCode } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { safeNextPath, sessionCookieName, sessionCookieOptions } from "@/lib/auth/policy";
import { codeRefused } from "@/lib/security/person";
import { afterSignIn, challengeCookieName, clearCookie, readCookie } from "@/lib/security/sign-in";

const schema = z.object({ code: z.string().trim().min(1).max(60), next: z.string().max(2000).optional() }).strict();

/** The second step of signing in. The only thing it accepts is the challenge cookie of a first step that passed, with a correct code. */
export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter the code from your app, or a recovery code." }, { status: 400 });
  const db = getDb();
  const userAgent = request.headers.get("user-agent");
  const result = await passTwoStepChallenge(db, { token: readCookie(request, challengeCookieName()), code: parsed.data.code, userAgent });
  if (!result.ok) {
    if (result.reason === "no_challenge") {
      const response = NextResponse.json({ error: "This sign-in has expired. Start again.", restart: true }, { status: 401 });
      clearCookie(response, challengeCookieName());
      return response;
    }
    if (result.reason === "wrong" || result.reason === "locked") await recordRefusedCode(db, { userId: result.userId, method: result.method, locked: result.reason === "locked", userAgent });
    return codeRefused(result);
  }
  // Deletion may have begun while the code was being typed.
  if ((await getClosure(db, result.userId))?.status === "deleting") return NextResponse.json({ error: "This account is being deleted." }, { status: 410 });
  const response = NextResponse.json({ ok: true, next: safeNextPath(parsed.data.next), recoveryLeft: result.via === "recovery" ? result.recoveryLeft : null });
  response.cookies.set(sessionCookieName(), result.session.token, sessionCookieOptions(result.session.expiresAt));
  clearCookie(response, challengeCookieName());
  await recordAudit(db, { userId: result.userId, kind: "sign_in", detail: { method: result.method, sessionId: result.session.id, secondStep: result.via } });
  return afterSignIn(request, response, { userId: result.userId, method: result.method, sessionId: result.session.id, secondStep: result.via });
}

/** "Use a different account": forget the first step. */
export async function DELETE(request: Request) {
  await dropTwoStepChallenge(getDb(), readCookie(request, challengeCookieName()));
  const response = NextResponse.json({ ok: true });
  clearCookie(response, challengeCookieName());
  return response;
}
