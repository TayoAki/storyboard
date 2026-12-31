import { composerDraftId, getDb, identityFrom, mailReaderFor, saveComposerDraft } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { draftFields, idField, refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({
  composerId: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/),
  revision: z.number().int().min(1).max(2_000_000_000),
  draftId: idField.optional(),
  retryCreate: z.boolean().optional(),
  threadId: idField.optional(),
  inReplyToMessageId: idField.optional(),
  /** Who it goes out as: one of the user's own identities, or null for the mailbox itself. Its address is checked again by the mail provider. */
  identityId: idField.nullable().optional(),
  ...draftFields,
});

/**
 * Autosave. Queues saving the composer's text as a draft; the worker writes
 * it. Answers with the request to follow at /api/mail/drafts/saves/[batchId].
 * 409 with a `code` when it cannot be saved right now (see saveComposerDraft).
 */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refuse(400, "The draft could not be read. Check the recipients, the subject and the message.", { code: "invalid" });
  const account = await requireAccount();
  const db = getDb();
  const { composerId, revision, draftId, retryCreate, threadId, inReplyToMessageId, identityId, to, cc, subject, body } = parsed.data;
  const from = identityId ? await identityFrom(db, account.id, identityId) : identityId === null ? { email: account.email } : undefined;
  if (from === null) return refuse(400, "The name and address you chose to write as are no longer there. Choose another.", { code: "invalid" });

  // A composer opened on an existing draft: make sure the draft is in this account's mailbox before binding to it.
  if (draftId && (await composerDraftId(db, account.id, composerId)) !== draftId) {
    const existing = await mailReaderFor(db, account).getDraft(draftId).catch(() => null);
    if (!existing) return refuse(404, "That draft was not found. It may have been sent or deleted.", { code: "not_found" });
  }
  const result = await saveComposerDraft(db, { accountId: account.id, composerId, revision, draftId, retryCreate, draft: { threadId, inReplyToMessageId, to, cc, subject, body, from } });
  if (!result.ok) return refuse(result.code === "invalid" ? 400 : 409, result.error, { code: result.code });
  return NextResponse.json({ ok: true, batchId: result.batchId, creating: result.creating });
}
