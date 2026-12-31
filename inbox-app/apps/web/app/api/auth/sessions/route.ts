import { getDb, listSessions, recordAudit, revokeAllSessions } from "@app/db";
import { NextResponse } from "next/server";
import { currentSession, devAccessDenied, notSignedIn } from "@/lib/account";
import { describeUserAgent } from "@/lib/auth/policy";
import { clearSessionCookie } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/** The signed-in person's live sessions. The token itself is never returned (only its hash is stored). */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const session = await currentSession();
  if (!session) return notSignedIn();
  const sessions = await listSessions(getDb(), session.user.id);
  return NextResponse.json({
    sessions: sessions.map((entry) => ({
      id: entry.id, device: describeUserAgent(entry.userAgent), method: entry.method, current: entry.id === session.id,
      createdAt: entry.createdAt, lastUsedAt: entry.lastUsedAt, expiresAt: entry.expiresAt,
    })),
  }, { headers: { "cache-control": "no-store" } });
}

/** Sign out everywhere: ends every session of this person, this one included. */
export async function DELETE() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const session = await currentSession();
  if (!session) return notSignedIn();
  const db = getDb();
  const ended = await revokeAllSessions(db, session.user.id);
  await recordAudit(db, { userId: session.user.id, kind: "sign_out_everywhere", detail: { sessions: ended } });
  const response = NextResponse.json({ ok: true, ended });
  clearSessionCookie(response);
  return response;
}
