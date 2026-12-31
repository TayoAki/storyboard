import { getDb, recordAudit, revokeSession } from "@app/db";
import { NextResponse } from "next/server";
import { currentSession, devAccessDenied, notSignedIn } from "@/lib/account";
import { clearSessionCookie } from "@/lib/auth/session";

/** Ends one of the signed-in person's sessions. Someone else's session id is "not found". */
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const session = await currentSession();
  if (!session) return notSignedIn();
  const { id } = await context.params;
  const db = getDb();
  if (!(await revokeSession(db, { userId: session.user.id, sessionId: id }))) return NextResponse.json({ error: "That session was not found. It may have ended already." }, { status: 404 });
  await recordAudit(db, { userId: session.user.id, kind: "session_revoked", detail: { sessionId: id } });
  const response = NextResponse.json({ ok: true, current: id === session.id });
  if (id === session.id) clearSessionCookie(response);
  return response;
}
