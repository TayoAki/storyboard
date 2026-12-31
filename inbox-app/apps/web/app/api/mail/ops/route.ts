import { getDb, MAX_MAILBOX_OPS, OPENED_CAPTION, requestMailboxOps, type MailboxOp } from "@app/db";
import { MAIL_OP_NAMES, type MailOpName } from "@app/mail";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({
  action: z.enum(MAIL_OP_NAMES as unknown as [MailOpName, ...MailOpName[]]),
  threadIds: z.array(z.string().min(1).max(300)).min(1).max(MAX_MAILBOX_OPS),
  label: z.string().trim().min(1).max(100).optional(),
  /** True for the "mark read" that opening a conversation makes: it is kept out of the recent changes list. */
  opened: z.boolean().optional(),
});

/** Words for the recent changes list: "Archived 3 conversations". */
function caption(action: MailOpName, count: number, label?: string): string {
  const what = count === 1 ? "1 conversation" : `${count.toLocaleString("en")} conversations`;
  switch (action) {
    case "archive": return `Archived ${what}`;
    case "unarchive": return `Moved ${what} to the inbox`;
    case "mark_read": return `Marked ${what} read`;
    case "mark_unread": return `Marked ${what} unread`;
    case "star": return `Starred ${what}`;
    case "unstar": return `Removed the star from ${what}`;
    case "add_label": return `Labelled ${what} “${label}”`;
    case "remove_label": return `Removed “${label}” from ${what}`;
  }
}

/**
 * Queue one change for a set of conversations. Nothing is changed here: the
 * worker applies it and records how to undo it. Answers with the batch id to
 * follow at /api/mail/batches/<id>.
 */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Choose at least one conversation and a change to make." }, { status: 400 });
  const { action, label, opened } = body.data;
  const needsLabel = action === "add_label" || action === "remove_label";
  if (needsLabel && !label) return NextResponse.json({ error: "Give the label a name." }, { status: 400 });
  const threadIds = [...new Set(body.data.threadIds)];
  if (opened && (action !== "mark_read" || threadIds.length !== 1)) return NextResponse.json({ error: "Opening marks one conversation read." }, { status: 400 });

  const account = await requireAccount();
  const ops: MailboxOp[] = threadIds.map((threadId) => (needsLabel ? { op: action, label, threadId } : { op: action, threadId }));
  const result = await requestMailboxOps(getDb(), { accountId: account.id, ops, label: opened ? OPENED_CAPTION : caption(action, threadIds.length, label) });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ ok: true, batchId: result.batchId, count: threadIds.length });
}
