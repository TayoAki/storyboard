import { getDb, getMailboxForUser, latestConnections, setMailboxStatus } from "@app/db";
import { isConnectedMailbox } from "@app/core";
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
  if (!isConnectedMailbox(mailbox.provider) || !mailbox.externalId) return NextResponse.json({ ok: true, status: mailbox.status, checked: false });

  const connector = connectorFromEnv();
  if (!connector) return NextResponse.json({ error: "The connection cannot be checked: COMPOSIO_API_KEY is not set." }, { status: 503 });
  try {
    const connection = await connector.getConnection(mailbox.externalId);
    // A connection that works again goes back to what it was: a mailbox whose new-mail trigger was never made still needs it.
    let status = mailbox.status;
    if (connection.status !== "ACTIVE") status = "disconnected";
    else if (status === "disconnected") {
      const made = (await latestConnections(db, session.user.id))[id];
      status = made && !made.triggerId ? "needs_trigger" : "active";
    }
    await setMailboxStatus(db, { userId: session.user.id, mailboxId: id, status });
    return NextResponse.json({ ok: true, status, checked: true, detail: connection.statusReason });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The provider could not be reached." }, { status: 502 });
  }
}
