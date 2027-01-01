import { getDb, getMailboxForUser, MAILBOX_LABEL_MAX, recordAudit, removeMailbox, renameMailbox, setDefaultMailbox } from "@app/db";
import { isConnectedMailbox } from "@app/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { currentSession, devAccessDenied, notSignedIn } from "@/lib/account";
import { confirmFirst } from "@/lib/security/person";
import { connectorFromEnv } from "@/lib/connect/composio";

type Context = { params: Promise<{ id: string }> };
const NOT_FOUND = { error: "That mailbox was not found." };

const patchSchema = z
  .object({ label: z.string().trim().max(MAILBOX_LABEL_MAX).nullable(), isDefault: z.literal(true) })
  .partial()
  .strict()
  .refine((value) => value.label !== undefined || value.isDefault !== undefined);

/** Rename a mailbox (the person's own name for it) or make it their default. */
export async function PATCH(request: Request, context: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const session = await currentSession();
  if (!session) return notSignedIn();
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: `Give a name of up to ${MAILBOX_LABEL_MAX} characters, or choose "make default".` }, { status: 400 });
  const { id } = await context.params;
  const db = getDb();
  const userId = session.user.id;
  if (!(await getMailboxForUser(db, userId, id))) return NextResponse.json(NOT_FOUND, { status: 404 });
  if (parsed.data.label !== undefined) await renameMailbox(db, { userId, mailboxId: id, label: parsed.data.label });
  if (parsed.data.isDefault) await setDefaultMailbox(db, { userId, mailboxId: id });
  return NextResponse.json({ ok: true, mailbox: await getMailboxForUser(db, userId, id) });
}

const deleteSchema = z.object({ confirm: z.string() });

/**
 * Remove a mailbox from the app: everything stored for it, then the mailbox
 * itself. The caller must send the mailbox's address back as `confirm`. For a
 * connected mailbox the connection is also removed at the provider (best
 * effort: a failure there is reported but does not keep the data here).
 */
export async function DELETE(request: Request, context: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const session = await currentSession();
  if (!session) return notSignedIn();
  const { id } = await context.params;
  const db = getDb();
  const mailbox = await getMailboxForUser(db, session.user.id, id);
  if (!mailbox) return NextResponse.json(NOT_FOUND, { status: 404 });
  const parsed = deleteSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || parsed.data.confirm.trim().toLowerCase() !== mailbox.email.toLowerCase()) {
    return NextResponse.json({ error: `Type ${mailbox.email} to confirm.` }, { status: 400 });
  }

  const unconfirmed = await confirmFirst();
  if (unconfirmed) return unconfirmed;

  let providerNote: string | null = null;
  if (isConnectedMailbox(mailbox.provider) && mailbox.externalId) {
    const connector = connectorFromEnv();
    if (!connector) providerNote = "The connection at Composio was not removed, because no API key is set here.";
    else {
      try {
        await connector.removeConnection(mailbox.externalId);
      } catch (error) {
        providerNote = `The connection at Composio could not be removed: ${error instanceof Error ? error.message : "unknown error"}`;
      }
    }
  }
  const result = await removeMailbox(db, { userId: session.user.id, mailboxId: id });
  if (!result.removed) return NextResponse.json(NOT_FOUND, { status: 404 });
  await recordAudit(db, { userId: session.user.id, kind: "mailbox_removed", detail: { mailboxId: id, provider: mailbox.provider, rows: result.rows, providerNote } });
  return NextResponse.json({ ok: true, rows: result.rows, providerNote });
}
