import { randomUUID } from "node:crypto";
import type { Db, Queryable } from "./db";
import { digestsTaking, listDigestDefinitions, type DigestDefinition } from "./digest-definitions";

/**
 * Emails that rules sent to a digest. An item is not tied to one digest: each
 * digest that takes the rule lists it once. It counts as reported only when a
 * digest holding it is being sent or was sent, so a failed digest loses nothing.
 */

export type DigestItem = {
  id: string; actionId: string; decisionId: string; messageId: string; ruleId: string | null; ruleName: string; from: string; subject: string; addedAt: Date;
};

const COLUMNS = `i.id, i.action_id as "actionId", i.decision_id as "decisionId", i.message_id as "messageId", i.rule_id as "ruleId", i.rule_name as "ruleName", i.from_email as "from", i.subject, i.added_at as "addedAt"`;
/** Reported by a run that went out or is going out. Expects the item as `i`; add conditions on the run `r`. */
const reported = (more = "") => `exists (select 1 from digest_item_runs x join digests r on r.id = x.run_id where x.item_id = i.id and r.kind = 'daily' and r.status in ('sending', 'sent') ${more})`;
/** An undo the worker has not carried out yet: the email is on its way back to the inbox. */
const BEING_UNDONE = "exists (select 1 from jobs j where j.key = 'undo:' || i.action_id and j.status in ('queued', 'running'))";

/**
 * Record an email for the digest. Safe to repeat for one action: the first
 * call decides whether the email leaves the inbox, and later calls repeat that
 * answer. It only leaves when some digest that is on will list it; otherwise
 * it would vanish without the user hearing about it.
 */
export async function addDigestItem(
  db: Queryable, accountId: string, actionId: string, message: { from: string; subject: string; inInbox: boolean },
): Promise<{ id: string; leaveInbox: boolean; digests: string[] }> {
  const [action] = await db.query("select a.rule_id, coalesce(a.rule_name, d.rule_name, 'Deleted rule') as rule_name from actions_log a join decisions d on d.id = a.decision_id where a.id = $1 and d.mail_account_id = $2", [actionId, accountId]);
  if (!action) throw new Error("The action no longer exists");
  const takers = digestsTaking(await listDigestDefinitions(db, accountId), action.rule_id);
  await db.query(
    `insert into digest_items (id, mail_account_id, action_id, decision_id, message_id, rule_id, rule_name, from_email, subject, left_inbox)
     select $1, $2, a.id, d.id, d.message_id, a.rule_id, $4, $5, $6, $7 from actions_log a join decisions d on d.id = a.decision_id where a.id = $3
     on conflict (action_id) do nothing`,
    [`item_${randomUUID()}`, accountId, actionId, action.rule_name, message.from, message.subject, message.inInbox && takers.length > 0],
  );
  const [item] = await db.query("select id, left_inbox from digest_items where action_id = $1", [actionId]);
  return { id: item.id, leaveInbox: item.left_inbox, digests: takers.map((digest) => digest.name) };
}

/** Take an item out again (undo). Digests already sent keep it in their history. */
export async function removeDigestItem(db: Queryable, actionId: string): Promise<void> {
  await db.query("update digest_items set removed_at = coalesce(removed_at, now()) where action_id = $1", [actionId]);
}

/**
 * What a digest built now would list: items of its rules that it has not
 * reported. An item another digest already reported is included only when it
 * was added in this digest's own period, so a new digest does not start by
 * repeating old mail.
 */
export async function itemsForDigest(db: Queryable, digest: DigestDefinition, periodStart: Date, periodEnd: Date): Promise<DigestItem[]> {
  if (!digest.sections.includes("items")) return [];
  return db.query<DigestItem>(
    `select ${COLUMNS} from digest_items i
     where i.mail_account_id = $1 and i.removed_at is null and i.added_at < $4 and ($5 = 'all' or i.rule_id = any($6))
       and not ${reported("and r.digest_id = $2")} and (i.added_at >= $3 or not ${reported()}) and not ${BEING_UNDONE}
     order by i.added_at, i.id`,
    [digest.accountId, digest.id, periodStart, periodEnd, digest.ruleScope, digest.ruleIds],
  );
}

/** Items no digest has reported yet, oldest first, each with the digests that will list it. */
export async function waitingDigestItems(db: Queryable, accountId: string, definitions: DigestDefinition[]): Promise<(DigestItem & { digestIds: string[] })[]> {
  const rows = await db.query<DigestItem>(`select ${COLUMNS} from digest_items i where i.mail_account_id = $1 and i.removed_at is null and not ${reported()} and not ${BEING_UNDONE} order by i.added_at, i.id`, [accountId]);
  return rows.map((item) => ({ ...item, digestIds: digestsTaking(definitions, item.ruleId).map((digest) => digest.id) }));
}

/** The items one run held, by rule and then in the order they were added. */
export async function itemsOfRun(db: Queryable, accountId: string, runId: string): Promise<(DigestItem & { removed: boolean })[]> {
  return db.query(
    `select ${COLUMNS}, (i.removed_at is not null) as removed from digest_item_runs x join digest_items i on i.id = x.item_id where x.run_id = $2 and i.mail_account_id = $1 order by i.rule_name, i.added_at, i.id`,
    [accountId, runId],
  );
}

/** Tie items to the run that is about to be sent. Call in the transaction that reserves the run. */
export async function claimDigestItems(tx: Queryable, runId: string, itemIds: string[]): Promise<void> {
  if (itemIds.length) await tx.query("insert into digest_item_runs (item_id, run_id) select id, $1 from digest_items where id = any($2) on conflict do nothing", [runId, itemIds]);
}

/** Once a digest is sent, its items can no longer be undone: the action loses its inverse and with it the Undo button. */
export async function closeDigestItems(tx: Queryable, runId: string): Promise<void> {
  await tx.query(
    `update actions_log a set inverse = null from digest_items i join digest_item_runs x on x.item_id = i.id
     where x.run_id = $1 and a.id = i.action_id and a.status = 'applied' and a.type = 'add_to_digest'`,
    [runId],
  );
}
