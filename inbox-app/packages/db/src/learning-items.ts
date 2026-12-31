import { senderDomain, TIER, type Rule } from "@app/core";
import { assignByUser, releaseSenders } from "./category-assign";
import { addColdAllowed, correctColdCheck } from "./cold-email";
import { joinTx } from "./compose";
import type { Db, Queryable } from "./db";
import { acceptSuggestion, EXCLUDE_THRESHOLD, INCLUDE_THRESHOLD, suggestPatterns } from "./patterns";
import { rowToRule } from "./repo";
import { assertMayChangeRules } from "./team/locks";

/**
 * What the app could learn, and has learned, from what the user did in their
 * own mail program. One item is one rule (or the cold-email filter, or a
 * category) and one sender.
 *
 * A suggestion stays a suggestion until the user accepts it. With automatic
 * learning on, `learnAutomatically` accepts for them, but it can only add an
 * exception, or a sender to a rule that cannot send anything.
 */
export type LearningKind = "rule" | "cold" | "category";
/** noticed: not enough yet to suggest anything. suggested: waiting for the user. */
export type LearningState = "noticed" | "suggested" | "learned" | "dismissed" | "undone";
export type LearningItem = {
  id: string; kind: LearningKind; ruleId: string | null; ruleName: string | null; categoryId: string | null; categoryName: string | null;
  sender: string;
  /** True: "never for this sender". */
  exclude: boolean;
  state: LearningState;
  /** Learned: who decided. "elsewhere": the pattern was added on the rule's own screen. */
  how: "user" | "auto" | "elsewhere" | null;
  /** Conversations that count as evidence, and how many are needed before it is suggested. */
  evidence: number; needed: number;
  /** For a rule: emails that support it from inside the app as well (approved, rejected or undone there). */
  total: number;
  /** The rule can send email by itself, so a sender is never added to it automatically. */
  ruleSends: boolean;
  lastSeen: Date | null; createdAt: Date; decidedAt: Date | null; undoneAt: Date | null;
};

const NEEDED: Record<LearningKind, (exclude: boolean) => number> = {
  rule: (exclude) => (exclude ? EXCLUDE_THRESHOLD : INCLUDE_THRESHOLD),
  // A cold sender rarely writes more than once or twice, so one correction is worth asking about.
  cold: () => 1,
  category: () => 2,
};

/** True when matching this rule can lead to email leaving without a further question. Then only a person may add a sender to it. */
export const ruleCanSend = (rule: Pick<Rule, "kind" | "actions">): boolean => rule.kind === "lead_source" || rule.actions.some((action) => TIER[action.type] !== 1);

const SELECT = `select i.*, r.name as rule_name, r.kind as rule_kind, r.actions as rule_actions, c.name as category_name, p.id as live_pattern,
    e.evidence, e.last_seen
  from learning_items i left join rules r on r.id = i.rule_id left join sender_categories c on c.id = i.category_id
  left join sender_patterns p on p.rule_id = i.rule_id and p.field = 'from' and p.value = i.sender_email and p.exclude = i.exclude and i.kind = 'rule'
  left join lateral (select count(distinct m.thread_id) filter (where m.counts)::int as evidence, max(m.seen_at) as last_seen from mailbox_changes m where m.item_id = i.id) e on true`;

function toItem(row: any, supported: Map<string, number>): LearningItem {
  const kind = row.kind as LearningKind;
  const needed = NEEDED[kind](row.exclude);
  const total = kind === "rule" ? Math.max(row.evidence, supported.get(key(row.rule_id, row.sender_email, row.exclude)) ?? 0) : row.evidence;
  let state: LearningState = row.status === "open" ? "noticed" : row.status;
  let how = row.how;
  if (row.status === "open") {
    if (row.live_pattern) [state, how] = ["learned", "elsewhere"];
    else if (row.evidence > 0 && (kind === "rule" ? supported.has(key(row.rule_id, row.sender_email, row.exclude)) : row.evidence >= needed)) state = "suggested";
  }
  return {
    id: row.id, kind, ruleId: row.rule_id, ruleName: row.rule_name, categoryId: row.category_id, categoryName: row.category_name, sender: row.sender_email, exclude: row.exclude,
    state, how, evidence: row.evidence, needed, total, ruleSends: row.rule_kind ? ruleCanSend({ kind: row.rule_kind, actions: row.rule_actions }) : false,
    lastSeen: row.last_seen, createdAt: row.created_at, decidedAt: row.decided_at, undoneAt: row.undone_at,
  };
}
const key = (ruleId: string, sender: string, exclude: boolean) => `${ruleId}|${sender}|${exclude}`;
const supportedBy = async (db: Queryable, accountId: string, ruleId?: string) => new Map((await suggestPatterns(db, accountId, ruleId)).map((s) => [key(s.ruleId, s.value, s.exclude), s.count]));

/** Items of a mailbox, those waiting for the user first. An open item whose evidence was all taken back is left out. */
export async function listLearningItems(db: Queryable, accountId: string, limit = 200): Promise<LearningItem[]> {
  const rows = await db.query(`${SELECT} where i.mail_account_id = $1 and (i.status <> 'open' or e.evidence > 0) order by coalesce(e.last_seen, i.created_at) desc, i.id limit $2`, [accountId, limit]);
  const supported = await supportedBy(db, accountId);
  return rows.map((row) => toItem(row, supported));
}

export async function getLearningItem(db: Queryable, accountId: string, id: string): Promise<LearningItem | null> {
  const [row] = await db.query(`${SELECT} where i.id = $1 and i.mail_account_id = $2`, [id, accountId]);
  return row ? toItem(row, row.rule_id ? await supportedBy(db, accountId, row.rule_id) : new Map()) : null;
}

export async function countSuggestedItems(db: Queryable, accountId: string): Promise<number> {
  // Shown on every page, so the usual answer (nothing is open) costs one small query.
  if ((await db.query("select 1 from learning_items where mail_account_id = $1 and status = 'open' limit 1", [accountId])).length === 0) return 0;
  return (await listLearningItems(db, accountId)).filter((item) => item.state === "suggested").length;
}

export type SeenChange = {
  id: string; op: string; label: string | null; madeBy: "user" | "unsure"; note: string; from: string | null; subject: string | null; messageId: string; threadId: string;
  itemId: string | null; counts: boolean; reversedAt: Date | null; at: Date | null; seenAt: Date;
};
/** What was seen in the mailbox, newest first; or only the evidence of one item. */
export async function listSeenChanges(db: Queryable, accountId: string, opts: { itemId?: string; limit?: number; before?: string } = {}): Promise<SeenChange[]> {
  const rows = await db.query(
    "select * from mailbox_changes where mail_account_id = $1 and ($2::text is null or item_id = $2) and ($3::bigint is null or id < $3) order by id desc limit $4",
    [accountId, opts.itemId ?? null, opts.before && /^\d{1,18}$/.test(opts.before) ? opts.before : null, Math.max(1, Math.min(200, opts.limit ?? 50))],
  );
  return rows.map((row) => ({
    id: String(row.id), op: row.op, label: row.label, madeBy: row.made_by, note: row.note, from: row.from_email, subject: row.subject, messageId: row.message_id, threadId: row.thread_id,
    itemId: row.item_id, counts: row.counts, reversedAt: row.reversed_at, at: row.changed_at, seenAt: row.seen_at,
  }));
}

export type LearningResult = { ok: true } | { ok: false; code: "not_found" | "refused"; error: string };
const refused = (error: string): LearningResult => ({ ok: false, code: "refused", error });
const NOT_FOUND: LearningResult = { ok: false, code: "not_found", error: "That was not found." };

const lockItem = (tx: Queryable, accountId: string, id: string) => tx.query("select id from learning_items where id = $1 and mail_account_id = $2 for update", [id, accountId]).then((rows) => rows.length > 0);

/** Accept a suggestion. Worked out again from the evidence first, so only something the mailbox still supports can be learned. */
export async function acceptLearning(db: Db, accountId: string, id: string, how: "user" | "auto" = "user"): Promise<LearningResult> {
  return db.tx(async (tx) => {
    if (!(await lockItem(tx, accountId, id))) return NOT_FOUND;
    const item = (await getLearningItem(tx, accountId, id))!;
    if (item.state !== "suggested") return refused(item.state === "learned" ? "This has already been learned." : "This is no longer suggested.");
    let patternId: string | null = null;
    let replaced: unknown = null;

    if (item.kind === "rule") {
      if (how === "auto" && !item.exclude) {
        // Checked on the rule as it is now, and held until this is written, so an edit cannot slip in between.
        const [rule] = await tx.query("select * from rules where id = $1 for share", [item.ruleId]);
        if (!rule || ruleCanSend(rowToRule(rule))) return refused("This rule can send email, so only you can add a sender to it.");
      }
      const pattern = await acceptSuggestion(joinTx(tx), accountId, { ruleId: item.ruleId!, value: item.sender, exclude: item.exclude });
      if (!pattern) return refused("This is no longer suggested.");
      patternId = pattern.id;
    } else if (item.kind === "cold") {
      if (!item.exclude && how === "auto") return refused("Marking a sender as cold is left to you.");
      if (item.exclude && how === "auto") await addColdAllowed(tx, accountId, item.sender);
      else {
        const [check] = await tx.query<{ id: string }>(
          `select c.id from cold_email_checks c where c.mail_account_id = $1 and c.sender_email = $2
           order by (c.message_id in (select message_id from mailbox_changes where item_id = $3 and counts)) desc, (c.verdict = 'cold') = $4 desc, c.created_at desc limit 1`,
          [accountId, item.sender, item.id, item.exclude],
        );
        if (check) await correctColdCheck(joinTx(tx), accountId, check.id, !item.exclude);
        else if (item.exclude) await addColdAllowed(tx, accountId, item.sender);
        else return refused("The filter has not looked at any email from this sender yet, so there is nothing to mark. It will judge their next one.");
      }
    } else {
      if (how === "auto") return refused("Categories are left to you.");
      const senderId = await ensureSender(tx, accountId, item.sender);
      const [before] = await tx.query("select category_id, source from sender_category_assignments where sender_id = $1", [senderId]);
      replaced = before ? { categoryId: before.category_id, source: before.source } : null;
      await assignByUser(joinTx(tx), accountId, [senderId], item.categoryId);
    }
    await tx.query("update learning_items set status = 'learned', how = $2, pattern_id = $3, replaced = $4, decided_at = now(), undone_at = null where id = $1", [id, how, patternId, replaced ? JSON.stringify(replaced) : null]);
    return { ok: true };
  });
}

/** The row the senders feature would make for this address (same id), for a sender whose mail the app has not handled yet. */
async function ensureSender(tx: Queryable, accountId: string, email: string): Promise<string> {
  const [row] = await tx.query<{ id: string }>(
    `insert into senders (id, mail_account_id, email, domain, first_seen_at, last_seen_at) values ('snd_' || md5($1 || ':' || $2), $1, $2, $3, now(), now())
     on conflict (mail_account_id, email) do update set email = excluded.email returning id`,
    [accountId, email, senderDomain(email)],
  );
  return row!.id;
}

const stopSuggesting = (tx: Queryable, accountId: string, item: LearningItem) =>
  item.kind === "rule"
    ? tx.query("insert into pattern_suggestion_dismissals (mail_account_id, rule_id, field, value, exclude) values ($1, $2, 'from', $3, $4) on conflict do nothing", [accountId, item.ruleId, item.sender, item.exclude])
    : Promise.resolve([]);

/** "Not this": never suggest it again. What was seen stays on record. */
export async function dismissLearning(db: Db, accountId: string, id: string): Promise<LearningResult> {
  return db.tx(async (tx) => {
    if (!(await lockItem(tx, accountId, id))) return NOT_FOUND;
    const item = (await getLearningItem(tx, accountId, id))!;
    if (item.state !== "suggested" && item.state !== "noticed") return refused("There is no suggestion here to dismiss.");
    await stopSuggesting(tx, accountId, item);
    await tx.query("update learning_items set status = 'dismissed', decided_at = now() where id = $1", [id]);
    return { ok: true };
  });
}

/** Consider a dismissed or undone suggestion again. */
export async function reopenLearning(db: Db, accountId: string, id: string): Promise<LearningResult> {
  return db.tx(async (tx) => {
    if (!(await lockItem(tx, accountId, id))) return NOT_FOUND;
    const item = (await getLearningItem(tx, accountId, id))!;
    if (item.state !== "dismissed" && item.state !== "undone") return refused("This is not something you turned down.");
    if (item.kind === "rule") await tx.query("delete from pattern_suggestion_dismissals where mail_account_id = $1 and rule_id = $2 and field = 'from' and value = $3 and exclude = $4", [accountId, item.ruleId, item.sender, item.exclude]);
    await tx.query("update learning_items set status = 'open', how = null, pattern_id = null, replaced = null, decided_at = null, undone_at = null where id = $1", [id]);
    return { ok: true };
  });
}

/**
 * Take back something that was learned, and do not suggest it again. Only what
 * is still as it was learned is touched: a change the user made since is theirs.
 */
export async function undoLearning(db: Db, accountId: string, id: string): Promise<LearningResult> {
  return db.tx(async (tx) => {
    if (!(await lockItem(tx, accountId, id))) return NOT_FOUND;
    const [row] = await tx.query("select replaced, decided_at from learning_items where id = $1", [id]);
    const item = (await getLearningItem(tx, accountId, id))!;
    if (item.state !== "learned") return refused("There is nothing to undo here.");
    if (item.kind === "rule") {
      if (item.ruleId) await assertMayChangeRules(tx, accountId, [item.ruleId]);
      await tx.query("delete from sender_patterns where mail_account_id = $1 and rule_id = $2 and field = 'from' and value = $3 and exclude = $4", [accountId, item.ruleId, item.sender, item.exclude]);
    } else if (item.kind === "cold") {
      if (item.exclude) {
        await tx.query("delete from cold_email_allowed where mail_account_id = $1 and email = $2 and created_at >= $3::timestamptz - interval '1 second'", [accountId, item.sender, row.decided_at]);
        await tx.query("update cold_email_checks set correction = null, corrected_at = null where mail_account_id = $1 and sender_email = $2 and correction = 'not_cold' and corrected_at >= $3::timestamptz - interval '1 second'", [accountId, item.sender, row.decided_at]);
      } else await tx.query("update cold_email_checks set correction = null, corrected_at = null where mail_account_id = $1 and sender_email = $2 and correction = 'cold' and corrected_at >= $3::timestamptz - interval '1 second'", [accountId, item.sender, row.decided_at]);
    } else {
      const [now] = await tx.query("select s.id, a.category_id, a.source from senders s join sender_category_assignments a on a.sender_id = s.id where s.mail_account_id = $1 and s.email = $2", [accountId, item.sender]);
      if (now?.source === "user" && now.category_id === item.categoryId) {
        const before = row.replaced as { categoryId: string | null; source: string } | null;
        const stillThere = before?.source === "user" && (before.categoryId === null || (await tx.query("select 1 from sender_categories where id = $1", [before.categoryId])).length > 0);
        if (stillThere) await assignByUser(joinTx(tx), accountId, [now.id], before!.categoryId);
        else await releaseSenders(joinTx(tx), accountId, [now.id]);
      }
    }
    await stopSuggesting(tx, accountId, item);
    await tx.query("update learning_items set status = 'undone', undone_at = now() where id = $1", [id]);
    return { ok: true };
  });
}

/** Automatic learning, when the user turned it on. Everything it may not do is refused in `acceptLearning` and stays a suggestion. */
export async function learnAutomatically(db: Db, accountId: string): Promise<number> {
  const [on] = await db.query("select 1 from mailbox_watch where mail_account_id = $1 and enabled and auto_learn", [accountId]);
  if (!on) return 0;
  let learned = 0;
  for (const item of await listLearningItems(db, accountId)) {
    if (item.state !== "suggested") continue;
    if (item.kind === "cold" && item.evidence < EXCLUDE_THRESHOLD) continue; // one correction is enough to ask, not to act
    if ((await acceptLearning(db, accountId, item.id, "auto")).ok) learned++;
  }
  return learned;
}
