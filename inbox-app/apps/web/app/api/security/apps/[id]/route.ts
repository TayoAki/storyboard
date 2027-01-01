import { getChannel, getConnection, getMailboxForUser, getWebhook, listCalendarConnections, memberAccess, removeCalendarConnection, removeChannel, removeConnection, removeWebhook, setMailboxStatus } from "@app/db";
import { isConnectedMailbox } from "@app/core";
import { NextResponse } from "next/server";
import { connectorFromEnv } from "@/lib/connect/composio";
import { audit, bad, requirePersonWithMailbox, roleRefused } from "@/lib/security/person";

const NOT_FOUND = "That connection was not found.";

/**
 * Withdraw one connection. `id` is "mailbox:<id>" (the app loses access to the
 * mail; its own records stay), "channel:<id>" (nothing is sent there any
 * more and the saved address is deleted) or "calendar:<id>" (the app forgets
 * its key and the copies of those calendars). "tool:<id>" and "webhook:<id>"
 * are the connected tools: nothing more is sent to that server or address.
 */
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const person = await requirePersonWithMailbox();
  if (person instanceof NextResponse) return person;
  const [kind, id = ""] = decodeURIComponent((await context.params).id).split(/:(.*)/s);
  const { db, userId, account } = person;

  if (kind === "channel") {
    const channel = await getChannel(db, account.id, id);
    if (!channel) return bad(NOT_FOUND, 404);
    const refused = roleRefused(person.actor, "mailbox");
    if (refused) return refused;
    const result = await removeChannel(db, account.id, id);
    if (!result.ok) return bad(result.error, 409);
    await audit(person, "channel_revoked", { channel: channel.name, mailbox: account.email });
    return NextResponse.json({ ok: true, note: null });
  }

  if (kind === "calendar") {
    const calendar = (await listCalendarConnections(db, account.id)).find((entry) => entry.id === id);
    if (!calendar) return bad(NOT_FOUND, 404);
    const refused = roleRefused(person.actor, "mailbox");
    if (refused) return refused;
    if (!(await removeCalendarConnection(db, account.id, id))) return bad(NOT_FOUND, 404);
    await audit(person, "calendar_revoked", { calendar: calendar.label, mailbox: account.email });
    const service = calendar.provider === "google" ? "Google" : calendar.provider === "microsoft" ? "Microsoft" : null;
    return NextResponse.json({ ok: true, note: service && `The app has deleted its key and its copies. ${service} still lists the permission: remove it in your ${service} account too.` });
  }

  if (kind === "tool" || kind === "webhook") {
    const found = kind === "tool" ? await getConnection(db, account.id, id) : await getWebhook(db, account.id, id);
    if (!found) return bad(NOT_FOUND, 404);
    const refused = roleRefused(person.actor, "mailbox");
    if (refused) return refused;
    if (kind === "tool") {
      const result = await removeConnection(db, account.id, id);
      if (!result.ok) return bad(result.error, 409);
    } else if (!(await removeWebhook(db, account.id, id))) return bad(NOT_FOUND, 404);
    await audit(person, "tool_revoked", { name: found.name, kind, mailbox: account.email });
    return NextResponse.json({ ok: true, note: null });
  }

  const mailbox = kind === "mailbox" ? await getMailboxForUser(db, userId, id) : null;
  if (!mailbox || !isConnectedMailbox(mailbox.provider) || !mailbox.externalId) return bad(NOT_FOUND, 404);
  const refused = roleRefused(await memberAccess(db, userId, mailbox.id), "owner");
  if (refused) return refused;
  // The app stops first, whatever the provider answers.
  await setMailboxStatus(db, { userId, mailboxId: mailbox.id, status: "disconnected" });
  let note: string | null = null;
  const connector = connectorFromEnv();
  if (!connector) note = "The app has stopped using this mailbox, but could not end the connection itself: no Composio key is set here. Remove the access in your Google or Microsoft account too.";
  else {
    try {
      await connector.removeConnection(mailbox.externalId);
    } catch {
      note = "The app has stopped using this mailbox, but Composio did not confirm that the connection ended. Remove the access in your Google or Microsoft account too.";
    }
  }
  await audit(person, "mailbox_access_revoked", { mailbox: mailbox.email, confirmed: note === null });
  return NextResponse.json({ ok: true, note });
}
