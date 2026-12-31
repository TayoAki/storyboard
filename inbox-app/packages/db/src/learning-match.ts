import type { MailChange, MailChangeOp } from "@app/mail";
import { COLD_REVERT_JOB, coldRuleId } from "./cold-email";
import type { Queryable } from "./db";
import { MAILBOX_JOBS } from "./mailbox";
import { ARCHIVE_UNDO_JOB } from "./sender-archive";

/**
 * Who made a change in the mailbox: this app, or the user in their own mail
 * program? The mailbox does not say, so the change is held against the app's
 * own records.
 *
 * Why this is safe under delay and reordering:
 * - Every part of the app that changes a mailbox writes down what it is about
 *   to do BEFORE it calls the mail provider (an action goes to "executing", a
 *   batch item to "working", an undo exists as a queued job, a status label has
 *   its row). The records are read AFTER the changes were fetched. So by the
 *   time a change is seen, the record of it is there, however late the
 *   change shows up.
 * - No clock is compared. A record explains the same change to the same
 *   message whenever it was made, so late or out-of-order history cannot make
 *   the app's own work look like the user's.
 * - A doubtful case is "unsure", and nothing is learned from it. The price is
 *   that the user repeating by hand something the app once did to the same
 *   message goes unnoticed.
 *
 * ADDING CODE THAT CHANGES A MAILBOX? Go through one of the records below
 * (rule actions, `requestMailboxOps`), or add yours here.
 * apps/worker/test/learning-sources.test.ts fails for a source it does not know.
 */
export type ChangeMaker = { by: "app" | "user" | "unsure"; why: string };

const OPPOSITE: Record<MailChangeOp, MailChangeOp> = { add_label: "remove_label", remove_label: "add_label", archive: "unarchive", unarchive: "archive", mark_spam: "unmark_spam", unmark_spam: "mark_spam" };

/** SQL: action `a` does the change (op, label). Folders are a label plus leaving the inbox; the digest takes its emails out of the inbox too. */
export const actionDoes = (op: string, label: string) => `(
  (${op} = 'add_label' and ((a.type = 'label' and lower(trim(coalesce(a.params->>'label', 'Labelled'))) = ${label}) or (a.type = 'move_folder' and lower(trim(a.params->>'folder')) = ${label})))
  or (${op} = 'archive' and a.type in ('archive', 'move_folder', 'mark_spam', 'add_to_digest')) or (${op} = 'mark_spam' and a.type = 'mark_spam'))`;

/** States in which an action has certainly not touched the mailbox. "failed" and "unknown" may have. */
const NEVER_RAN = "('awaiting_approval', 'rejected', 'skipped', 'scheduled', 'cancelled')";
/** A batch item nobody has started on. */
const UNTOUCHED = "(i.status = 'pending' and i.error is null and jsonb_array_length(i.inverses) = 0)";

export async function whoMade(db: Queryable, accountId: string, change: Pick<MailChange, "messageId" | "threadId" | "op" | "label">): Promise<ChangeMaker> {
  const label = change.label?.trim().toLowerCase() ?? null;
  const args = [accountId, change.messageId, change.threadId, change.op, OPPOSITE[change.op], label];

  if (label !== null) {
    const names = await db.query(
      `select 1 from status_label_names where mail_account_id = $1 and label = $2
       union all select 1 from status_label_settings where mail_account_id = $1 and enabled and $2 in (lower(trim(needs_reply_label)), lower(trim(waiting_label)), lower(trim(done_label))) limit 1`,
      [accountId, label],
    );
    if (names.length > 0) return { by: "app", why: "One of the status labels this app keeps up to date" };
  }

  const [action] = await db.query<{ rule_name: string | null; undo: boolean; settled: boolean }>(
    `select a.rule_name, not did as undo, (did or a.undone_at is not null) as settled
     from decisions d join actions_log a on a.decision_id = d.id
     cross join lateral (select a.status not in ${NEVER_RAN} and ${actionDoes("$4::text", "$6::text")} as did) x
     where d.mail_account_id = $1 and d.message_id = $2 and $3::text is not null and (did or (${actionDoes("$5::text", "$6::text")} and (
       a.undone_at is not null
       or exists (select 1 from jobs j where j.type = 'undo-action' and j.payload->>'actionId' = a.id)
       or (a.rule_id = $7 and exists (select 1 from jobs j where j.type = $8 and j.payload->>'accountId' = $1 and j.payload->>'email' = lower(d.from_email))))))
     order by did desc, settled desc limit 1`,
    [...args, coldRuleId(accountId), COLD_REVERT_JOB],
  );
  if (action) {
    const rule = action.rule_name ? `“${action.rule_name}”` : "a rule";
    if (!action.undo) return { by: "app", why: `Done by ${rule}` };
    return action.settled ? { by: "app", why: `An undo in this app of what ${rule} did` } : { by: "unsure", why: `An undo of what ${rule} did was asked for in this app, so this may be that undo` };
  }

  const [batch] = await db.query<{ undo: boolean; settled: boolean; label: string | null }>(
    `select not did as undo, (did or b.status = 'undone') as settled, b.label
     from mailbox_batch_items i join mailbox_batches b on b.id = i.batch_id
     cross join lateral (select i.op = $4 and coalesce(lower(i.label), '') = coalesce($6::text, '') and not ${UNTOUCHED} as did) x
     where b.mail_account_id = $1 and ((i.target_kind = 'message' and i.target_id = $2) or (i.target_kind = 'thread' and i.target_id = $3))
       and (did or (i.op = $5 and coalesce(lower(i.label), '') = coalesce($6::text, '') and not ${UNTOUCHED}
         and (b.status in ('undoing', 'undone') or exists (select 1 from jobs j where j.type in ($7, '${ARCHIVE_UNDO_JOB}') and j.payload->>'batchId' = b.id))))
     order by did desc, settled desc limit 1`,
    [...args, MAILBOX_JOBS.undo],
  );
  if (batch) {
    if (!batch.undo) return { by: "app", why: batch.label ? `Done by you in this app (${batch.label})` : "Done by you in this app" };
    return batch.settled ? { by: "app", why: "An undo in this app" } : { by: "unsure", why: "An undo was asked for in this app, so this may be that undo" };
  }

  if (change.op === "archive" || change.op === "unarchive") {
    const [archived] = await db.query<{ settled: boolean }>(
      `select ($3 = 'archive' or b.status = 'undone') as settled from sender_archive_items i join sender_archive_batches b on b.id = i.batch_id
       where b.mail_account_id = $1 and i.message_id = $2 and (
         ($3 = 'archive' and not (i.status = 'pending' and i.error is null))
         or ($3 = 'unarchive' and i.status in ('archived', 'undone', 'working') and (b.status in ('undoing', 'undone') or exists (select 1 from jobs j where j.type = $4 and j.payload->>'batchId' = b.id))))
       order by settled desc limit 1`,
      [accountId, change.messageId, change.op, ARCHIVE_UNDO_JOB],
    );
    if (archived) return archived.settled ? { by: "app", why: "Archiving a sender’s mail in this app, or its undo" } : { by: "unsure", why: "Archiving a sender’s mail was being undone in this app" };
  }
  return { by: "user", why: "Not something this app did" };
}
