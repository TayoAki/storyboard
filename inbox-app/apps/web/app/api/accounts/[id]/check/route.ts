import { getDb, getMailboxForUser, setMailboxStatus } from "@app/db";
import { NextResponse } from "next/server";
import { currentSession, devAccessDenied, notSignedIn } from "@/lib/account";
import { connectorFromEnv } from "@/lib/connect/composio";

/** Ask the provider whether a connected mailbox still works, and note the answer. A test mailbox always does. */
export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const session = await currentSession();
  if (!session) return notSignedIn();
  const { id } = await context.params;
  const db = getDb();
  const mailbox = await getMailboxForUser(db, session.user.id, id);
  if (!mailbox) return NextResponse.json({ error: "That mailbox was not found." }, { status: 404 });
  if (mailbox.provider !== "composio" || !mailbox.externalId) return NextResponse.json({ ok: true, status: mailbox.status, checked: false });

  const connector = connectorFromEnv();
  if (!connector) return NextResponse.json({ error: "The connection cannot be checked: COMPOSIO_API_KEY is not set." }, { status: 503 });
  try {
    const connection = await connector.getConnection(mailbox.externalId);
    // A mailbox still waiting for its new-mail trigger keeps that mark while the connection itself is fine.
    const status = connection.status === "ACTIVE" ? (mailbox.status === "needs_trigger" ? "needs_trigger" : "active") : "disconnected";
    await setMailboxStatus(db, { userId: session.user.id, mailboxId: id, status });
    return NextResponse.json({ ok: true, status, checked: true, detail: connection.statusReason });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The provider could not be reached." }, { status: 502 });
  }
}
