import { ATTACHMENT_LIMITS } from "@app/core";
import { getDb, mailReaderFor, requestDraftFiles } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { idField, refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const NOT_FOUND = "That draft was not found. It may have been sent or deleted.";

/** The files a draft carries in the mailbox right now. */
export async function GET(_request: Request, { params }: { params: Promise<{ draftId: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const draft = await mailReaderFor(getDb(), await requireAccount()).getDraft((await params).draftId).catch(() => null);
  return draft ? NextResponse.json({ files: draft.attachments ?? [] }, { headers: { "cache-control": "no-store" } }) : refuse(404, NOT_FOUND);
}

const schema = z.object({
  /** Ids (from GET) of the files that stay on the draft. Any other is taken off. */
  keep: z.array(idField).max(50),
  /** Uploads to add. */
  uploadIds: z.array(idField).max(ATTACHMENT_LIMITS.filesPerEmail).default([]),
});

/**
 * Decide which files a draft carries. The worker does it; follow the request
 * at /api/mail/drafts/saves/[batchId]. Until it is finished the draft cannot
 * be sent, so an email never leaves without the files on the screen.
 */
export async function PUT(request: Request, { params }: { params: Promise<{ draftId: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refuse(400, "Say which files the draft should carry.");
  const account = await requireAccount();
  const db = getDb();
  const { draftId } = await params;
  const draft = await mailReaderFor(db, account).getDraft(draftId).catch(() => null);
  if (!draft) return refuse(404, NOT_FOUND);
  const keep = (draft.attachments ?? []).filter((file) => parsed.data.keep.includes(file.id)).map(({ id, name, size }) => ({ id, name, size }));
  if (keep.length !== new Set(parsed.data.keep).size) return refuse(409, "The files on this draft have changed. Reload the page.", { code: "changed" });
  const result = await db.tx((tx) => requestDraftFiles(tx, { accountId: account.id, draftId, keep, uploadIds: parsed.data.uploadIds }));
  if (!result.ok) return refuse("code" in result && result.code !== "invalid" ? 409 : 400, result.error, "code" in result ? { code: result.code } : {});
  return NextResponse.json({ ok: true, batchId: result.batchId });
}
