import { randomUUID } from "node:crypto";
import { createSandboxStore, getDb, getReplyThreadById, ingestMessageEvent } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({
  threadId: z.string().min(1).max(100),
  /** "mine": the account owner replies. "theirs": the other person writes back. */
  direction: z.enum(["mine", "theirs"]),
  body: z.string().min(1).max(20000),
});

/**
 * Sandbox only: add a message to an existing sandbox conversation and push the
 * event, exactly as a provider would after the user (or the other person)
 * wrote. This fakes mail arriving; it does not send anything anywhere.
 */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Write a message first." }, { status: 400 });

  const db = getDb();
  const account = await requireAccount();
  if (account.provider !== "sandbox") return NextResponse.json({ error: "This only works with the sandbox mailbox." }, { status: 400 });
  const thread = await getReplyThreadById(db, account.id, parsed.data.threadId);
  if (!thread) return NextResponse.json({ error: "That conversation was not found." }, { status: 404 });

  const mine = parsed.data.direction === "mine";
  const id = `sbx_${randomUUID()}`;
  await createSandboxStore(db, account.id).insert({
    id, threadId: thread.thread_id, kind: mine ? "sent" : "inbound",
    fromName: mine ? null : thread.contact_name, fromEmail: mine ? account.email : thread.contact_email,
    toEmail: mine ? thread.contact_email : account.email,
    subject: /^re:/i.test(thread.subject) ? thread.subject : `Re: ${thread.subject}`,
    body: parsed.data.body, labels: [], archived: false, isRead: mine, starred: false, authPass: true, createdAt: new Date(),
  });
  await ingestMessageEvent(db, { accountId: account.id, provider: "sandbox", eventId: `evt_${id}`, messageId: id, payload: { messageId: id } });
  return NextResponse.json({ ok: true, messageId: id });
}
