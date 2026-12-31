import { findSession, getDb, recordAudit, revokeSessionByToken } from "@app/db";
import { NextResponse } from "next/server";
import { clearSessionCookie, presentedToken } from "@/lib/auth/session";

/** Ends this browser's session. Works signed out too (the cookie is simply cleared). */
export async function POST(request: Request) {
  const db = getDb();
  const token = presentedToken(request);
  const session = await findSession(db, token);
  await revokeSessionByToken(db, token);
  if (session) await recordAudit(db, { userId: session.user.id, kind: "sign_out", detail: { sessionId: session.id } });
  const response = NextResponse.json({ ok: true });
  clearSessionCookie(response);
  return response;
}
