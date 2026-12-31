import { getDb, getDraftRequest, mailReaderFor, requestSaveDraft } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { replyPrefill } from "@/components/compose/prefill";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readBody, refuse } from "../shared";

const schema = z.object({ threadId: z.string().min(1).max(300).optional(), to: z.array(z.string().max(254)).max(20), subject: z.string().max(300), text: z.string().trim().min(1).max(20_000) });

/** Save the text with free times as a draft: a reply in a conversation, or a new email. Nothing is sent. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  const account = await requireAccount();
  const db = getDb();
  const { threadId, to, subject, text } = body.data;
  let draft = { to, cc: [] as string[], subject: subject.trim() || "Finding a time", body: text, inReplyToMessageId: undefined as string | undefined };
  if (threadId) {
    // Recipients of a reply come from the conversation, never from the request.
    const thread = await mailReaderFor(db, account).getThread(threadId).catch(() => null);
    const last = thread && ([...thread.messages].reverse().find((message) => !message.isOutbound) ?? thread.messages.at(-1));
    if (!last) return refuse(404, "That conversation was not found.");
    const reply = replyPrefill({ ...last, cc: last.cc ?? [] }, account.email, false);
    draft = { to: reply.to, cc: reply.cc, subject: reply.subject, body: `${text}${reply.body}`, inReplyToMessageId: reply.inReplyToMessageId };
  }
  const saved = await requestSaveDraft(db, { accountId: account.id, draft });
  return saved.ok ? NextResponse.json({ ok: true, id: saved.batchId }) : refuse(400, saved.error);
}

/** Where a saved draft stands: ?id=… */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const status = await getDraftRequest(getDb(), (await requireAccount()).id, new URL(request.url).searchParams.get("id") ?? "");
  return status ? NextResponse.json({ status: status.status, draftId: status.draftId, error: status.error }) : refuse(404, "That draft was not found.");
}
