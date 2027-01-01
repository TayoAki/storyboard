import { draftSaveInFlight, getComposeSettings, getDb, mailReaderFor, MAX_SEND_DELAY_MS, requestComposedSend } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { checkMode, preSendChecks, unmetChecks } from "@/components/compose/checks";
import { uniqueAddresses } from "@/components/compose/prefill";
import { conversationDomains, draftFields, idField, refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({
  draftId: idField,
  ...draftFields,
  /** The codes of the pre-send checks the person chose to send in spite of. */
  acknowledged: z.array(z.string().max(40)).max(20).default([]),
  /** "Send and archive": the conversation leaves the inbox once the email has gone. */
  archive: z.boolean().default(false),
  /** "Send later": when to send. Without it the email goes after the account's undo time. */
  sendAt: z.string().datetime({ offset: true }).optional(),
});

const text = (value: string) => value.replace(/\r\n?/g, "\n");
const same = (a: string[], b: string[]) => a.length === b.length && a.every((value, index) => value === b[index]);

/**
 * Send a saved draft. Nothing goes out from here: this queues the send for
 * the worker, after making sure that
 *   - the draft in the mailbox is exactly what is on the person's screen, and
 *   - every pre-send check it trips was acknowledged.
 * The answer carries the time until which "Undo send" works.
 */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refuse(400, "The email could not be read. Check the recipients, the subject and the message.", { code: "invalid" });
  const input = parsed.data;
  const account = await requireAccount();
  const db = getDb();

  if (await draftSaveInFlight(db, account.id, input.draftId)) return refuse(409, "The draft is still being saved. Try again in a moment.", { code: "saving" });
  const reader = mailReaderFor(db, account);
  const draft = await reader.getDraft(input.draftId).catch(() => null);
  if (!draft) return refuse(404, "That draft was not found. It may have been sent or deleted.", { code: "not_found" });

  const domains = await conversationDomains(reader, draft.threadId, account.email);
  const threaded = domains !== undefined;
  const to = uniqueAddresses(draft.to);
  const cc = uniqueAddresses(draft.cc);
  // Some providers keep the conversation's own subject on a reply, so the subject is only compared where it is stored as written.
  const subjectKept = account.provider === "sandbox" || !threaded;
  const unchanged = same(to, uniqueAddresses(input.to)) && same(cc, uniqueAddresses(input.cc)) && text(draft.body) === text(input.body) && (!subjectKept || draft.subject === input.subject);
  if (!unchanged) return refuse(409, "The saved draft is not the same as what is on your screen, so it was not sent. Wait for “Saved” and try again.", { code: "changed" });

  const checks = preSendChecks({ mode: checkMode(threaded, draft.body), to, cc, subject: draft.subject, body: draft.body, threadDomains: domains, attachments: draft.attachments?.length });
  const unmet = unmetChecks(checks, input.acknowledged);
  if (unmet.length > 0) return refuse(409, unmet.some((check) => check.severity === "block") ? unmet[0]!.title : "Look at these before sending.", { code: "checks", checks: unmet });

  let sendAfter: Date | undefined;
  let undoSeconds = 0;
  if (input.sendAt) {
    sendAfter = new Date(input.sendAt);
    const ahead = sendAfter.getTime() - Date.now();
    if (ahead <= 0) return refuse(400, "Choose a time that has not passed yet.", { code: "invalid" });
    if (ahead > MAX_SEND_DELAY_MS) return refuse(400, "An email can be scheduled at most 24 hours ahead.", { code: "invalid" });
  } else {
    undoSeconds = (await getComposeSettings(db, account.id)).undoSeconds;
    if (undoSeconds > 0) sendAfter = new Date(Date.now() + undoSeconds * 1000);
  }

  const result = await requestComposedSend(db, { accountId: account.id, draftId: draft.draftId, sendAfter, mode: input.sendAt ? "later" : "now", summary: { to: draft.to, cc: draft.cc, subject: draft.subject }, archiveThread: input.archive ? draft.threadId : null });
  if (!result.ok) return refuse(result.code === "invalid" ? 400 : 409, result.error, { code: result.code });
  return NextResponse.json({ ok: true, sendId: result.sendId, sendAfter: result.sendAfter?.toISOString() ?? null, undoSeconds, scheduled: !!input.sendAt });
}
