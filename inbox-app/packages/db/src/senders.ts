import { isBlockableAddress, senderDomain, suggestSender, unsubscribeHost, unsubscribeWay, type CategoryColor, type CategorySource, type Suggestion, type UnsubscribeWay } from "@app/core";
import type { Db, Queryable } from "./db";
import { upsertRule } from "./repo";

/**
 * Most senders one account can stop seeing. They all live in one rule's
 * "from" list, which is checked for every incoming email; 500 addresses is
 * about 15 KB and still matches in well under a millisecond.
 */
export const MAX_BLOCKED_SENDERS = 500;
export const BLOCK_RULE_NAME = "Unsubscribed senders";
export const BLOCK_RULE_LABEL = "Unsubscribed";
/** The senders screen loads at most this many senders, busiest first. */
export const MAX_SENDERS_LISTED = 2000;

export const blockRuleId = (accountId: string) => `rule_unsubscribed_${accountId}`;

export type SenderStatus = "new" | "kept" | "unsubscribed";

export type Sender = {
  id: string;
  email: string;
  name: string | null;
  domain: string;
  firstSeenAt: Date;
  lastSeenAt: Date;
  /** Emails ever seen. */
  total: number;
  /** Emails in the last 30 days. */
  recent: number;
  matched: number;
  archived: number;
  neededApproval: number;
  /** A link the user can open. Null when none was found or the stored one is not safe to show. */
  unsubscribeUrl: string | null;
  unsubscribeHost: string | null;
  /** Whether the app can unsubscribe by itself, a person has to on a page, or there is no way to ask. */
  unsubscribeWay: UnsubscribeWay;
  /** Where the app's own attempt is. Null when it did not try. */
  unsubscribeState: "asking" | "done" | "needs_you" | null;
  unsubscribeNote: string | null;
  status: SenderStatus;
  blocked: boolean;
  /** Why this sender is worth a look, when it is. */
  suggestion: Suggestion | null;
  category: SenderCategory | null;
};

/** The sender's category. `id` and `name` are null when the user chose "no category"; null as a whole when nothing was ever set. */
export type SenderCategory = { id: string | null; name: string | null; color: CategoryColor | null; source: CategorySource; ruleName: string | null; confidence: number | null; reason: string | null; assignedAt: Date };

/**
 * Count one inbound email for its sender. Safe to call twice for the same
 * message: the second call changes nothing.
 */
export async function recordSenderMessage(
  db: Db,
  input: {
    accountId: string;
    messageId: string;
    from: { name?: string | null; email: string };
    receivedAt: Date;
    unsubscribeUrl: string | null;
    /** The link takes the one-press request (RFC 8058). */
    oneClick?: boolean;
    /** "mailto:…" from the List-Unsubscribe header. */
    mailto?: string | null;
    matched: boolean;
    archived: boolean;
    neededApproval: boolean;
    /** Set when the email was processed again: an email already counted gets its matched/archived/approval flags updated. */
    refresh?: boolean;
    /** As the mailbox had it when the email was handled. */
    read?: boolean;
  },
): Promise<{ counted: boolean }> {
  const email = input.from.email.trim().toLowerCase();
  if (!email) return { counted: false };
  const name = input.from.name?.trim().slice(0, 200) || null;
  // Never store a link that is not safe to show later.
  const link = unsubscribeHost(input.unsubscribeUrl) ? input.unsubscribeUrl : null;
  return db.tx(async (tx) => {
    const [sender] = await tx.query<{ id: string }>(
      `insert into senders (id, mail_account_id, email, name, domain, first_seen_at, last_seen_at)
       values ('snd_' || md5($1 || ':' || $2), $1, $2, $3, $4, $5, $5)
       on conflict (mail_account_id, email) do update set email = excluded.email returning id`,
      [input.accountId, email, name, senderDomain(email), input.receivedAt],
    );
    const inserted = await tx.query(
      `insert into sender_messages (mail_account_id, message_id, sender_id, received_at, matched, archived, needed_approval, read)
       values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict do nothing returning message_id`,
      [input.accountId, input.messageId, sender!.id, input.receivedAt, input.matched, input.archived, input.neededApproval, input.read ?? null],
    );
    if (inserted.length === 0) {
      if (input.refresh) {
        await tx.query(
          "update sender_messages set matched = $3, archived = $4, needed_approval = $5 where mail_account_id = $1 and message_id = $2",
          [input.accountId, input.messageId, input.matched, input.archived, input.neededApproval],
        );
      }
      return { counted: false };
    }
    await tx.query(
      `update senders set message_count = message_count + 1,
         name = case when $3::timestamptz >= last_seen_at then coalesce($2, name) else coalesce(name, $2) end,
         first_seen_at = least(first_seen_at, $3), last_seen_at = greatest(last_seen_at, $3),
         unsubscribe_url = case when $4::text is not null and $3 >= coalesce(unsubscribe_seen_at, '-infinity') then $4 else unsubscribe_url end,
         unsubscribe_one_click = case when $4::text is not null and $3 >= coalesce(unsubscribe_seen_at, '-infinity') then $5 else unsubscribe_one_click end,
         unsubscribe_mailto = case when $6::text is not null and $3 >= last_seen_at then $6 else unsubscribe_mailto end,
         unsubscribe_seen_at = case when $4::text is not null then greatest(coalesce(unsubscribe_seen_at, '-infinity'), $3) else unsubscribe_seen_at end
       where id = $1`,
      [sender!.id, name, input.receivedAt, link, Boolean(link && input.oneClick), input.mailto?.slice(0, 1000) || null],
    );
    return { counted: true };
  });
}

function toSender(row: any): Sender {
  const host = unsubscribeHost(row.unsubscribe_url);
  const sender: Sender = {
    id: row.id, email: row.email, name: row.name, domain: row.domain,
    firstSeenAt: row.first_seen_at, lastSeenAt: row.last_seen_at,
    total: row.message_count, recent: row.recent ?? 0, matched: row.matched ?? 0, archived: row.archived ?? 0,
    neededApproval: row.needed_approval ?? 0,
    unsubscribeUrl: host ? row.unsubscribe_url : null, unsubscribeHost: host,
    unsubscribeWay: unsubscribeWay({ url: row.unsubscribe_url, oneClick: row.unsubscribe_one_click, mailto: row.unsubscribe_mailto }, row.own_email),
    unsubscribeState: row.unsubscribe_state, unsubscribeNote: row.unsubscribe_note,
    status: row.status, blocked: row.blocked, suggestion: null,
    category: row.category_source
      ? { id: row.category_id, name: row.category_name, color: row.category_color, source: row.category_source, ruleName: row.category_rule, confidence: row.category_confidence, reason: row.category_reason, assignedAt: row.category_at }
      : null,
  };
  if (sender.status === "new" && !sender.blocked) {
    sender.suggestion = suggestSender({
      total: sender.total, recent: sender.recent, archived: sender.archived,
      keptByRule: row.kept_by_rule ?? 0, hasUnsubscribeLink: host !== null,
    });
  }
  return sender;
}

const SENDER_SELECT = `
  select s.*, own.email as own_email, m.recent, m.matched, m.archived, m.needed_approval, m.kept_by_rule,
    ca.source as category_source, ca.category_id, ca.confidence as category_confidence, ca.reason as category_reason, ca.assigned_at as category_at,
    cc.name as category_name, cc.color as category_color, cr.name as category_rule
  from senders s
  join mail_accounts own on own.id = s.mail_account_id
  left join sender_category_assignments ca on ca.sender_id = s.id
  left join sender_categories cc on cc.id = ca.category_id
  left join rules cr on cr.id = ca.rule_id
  left join lateral (
    select count(*) filter (where received_at >= now() - interval '30 days')::int as recent,
           count(*) filter (where matched)::int as matched,
           count(*) filter (where archived)::int as archived,
           count(*) filter (where needed_approval)::int as needed_approval,
           count(*) filter (where matched and not archived)::int as kept_by_rule
    from sender_messages where sender_id = s.id
  ) m on true`;

export async function listSenders(db: Queryable, accountId: string): Promise<Sender[]> {
  const rows = await db.query(`${SENDER_SELECT} where s.mail_account_id = $1 order by s.message_count desc, s.last_seen_at desc limit ${MAX_SENDERS_LISTED}`, [accountId]);
  return rows.map(toSender);
}

export type SenderDetail = {
  sender: Sender;
  /** Latest emails, from the activity log. Subjects only: bodies are never stored. */
  emails: { decisionId: string; messageId: string; subject: string; at: Date; status: string; ruleName: string | null }[];
  rules: { name: string; count: number }[];
  /** Emails per week, oldest first, for the last 12 weeks. */
  weeks: { start: Date; count: number }[];
};

export async function getSenderDetail(db: Queryable, accountId: string, senderId: string): Promise<SenderDetail | null> {
  const [row] = await db.query(`${SENDER_SELECT} where s.mail_account_id = $1 and s.id = $2`, [accountId, senderId]);
  if (!row) return null;
  const sender = toSender(row);
  const emails = await db.query(
    `select id, message_id, subject, created_at, status, rule_name from decisions
     where mail_account_id = $1 and lower(from_email) = $2 and not (status = 'skipped' and reason = 'Sent by the account owner')
     order by created_at desc limit 20`,
    [accountId, sender.email],
  );
  const rules = await db.query(
    `select rule_name as name, count(*)::int as count from decisions
     where mail_account_id = $1 and lower(from_email) = $2 and rule_name is not null group by rule_name order by count(*) desc, rule_name`,
    [accountId, sender.email],
  );
  const weeks = await db.query(
    `select w.start, count(m.message_id)::int as count
     from generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '1 week') as w(start)
     left join sender_messages m on m.sender_id = $1 and m.received_at >= w.start and m.received_at < w.start + interval '1 week'
     group by w.start order by w.start`,
    [sender.id],
  );
  return {
    sender,
    emails: emails.map((e) => ({ decisionId: e.id, messageId: e.message_id, subject: e.subject, at: e.created_at, status: e.status, ruleName: e.rule_name })),
    rules: rules.map((r) => ({ name: r.name, count: r.count })),
    weeks: weeks.map((w) => ({ start: w.start, count: w.count })),
  };
}

export type SenderAction = "keep" | "unsubscribe" | "reset" | "block" | "unblock";
export type SenderActionResult = { changed: number; skipped: { email: string; reason: string }[] };

export class SenderLimitError extends Error {}

/**
 * Apply one choice to many senders.
 * - keep: wanted. Stops being suggested, and is unblocked if it was blocked.
 * - unsubscribe: the user finished on the sender's page themselves (the app's own way is startUnsubscribe).
 * - reset: back to undecided.
 * - block / unblock: add to or remove from the account's "Unsubscribed senders" rule.
 */
export async function applySenderAction(db: Db, accountId: string, senderIds: string[], action: SenderAction): Promise<SenderActionResult> {
  return db.tx(async (tx) => {
    await lockRule(tx, accountId);
    const senders = await tx.query<{ id: string; email: string; blocked: boolean }>(
      "select id, email, blocked from senders where mail_account_id = $1 and id = any($2)",
      [accountId, senderIds],
    );
    const skipped: SenderActionResult["skipped"] = [];
    let ids = senders.map((s) => s.id);

    if (action === "block") {
      const ok = senders.filter((s) => isBlockableAddress(s.email));
      for (const s of senders) if (!isBlockableAddress(s.email)) skipped.push({ email: s.email, reason: "This address cannot be used in a rule" });
      const n = (await tx.query<{ n: number }>("select count(*)::int as n from senders where mail_account_id = $1 and blocked", [accountId]))[0]!.n;
      const adding = ok.filter((s) => !s.blocked).length;
      if (n + adding > MAX_BLOCKED_SENDERS) {
        throw new SenderLimitError(`You can stop seeing up to ${MAX_BLOCKED_SENDERS} senders. ${n} are on the list now, so there is room for ${Math.max(0, MAX_BLOCKED_SENDERS - n)} more.`);
      }
      ids = ok.map((s) => s.id);
      await tx.query("update senders set blocked = true, blocked_at = coalesce(blocked_at, now()) where id = any($1) and not blocked", [ids]);
    } else if (action === "unblock") {
      await tx.query("update senders set blocked = false, blocked_at = null where id = any($1)", [ids]);
    } else if (action === "keep") {
      await tx.query("update senders set status = 'kept', status_changed_at = now(), unsubscribe_state = null, unsubscribe_note = null, unsubscribe_run = null, blocked = false, blocked_at = null where id = any($1)", [ids]);
    } else {
      await tx.query("update senders set status = $2, status_changed_at = now(), unsubscribe_state = $3, unsubscribe_note = null, unsubscribe_run = null where id = any($1)", [ids, action === "unsubscribe" ? "unsubscribed" : "new", action === "unsubscribe" ? "done" : null]);
    }
    if (action === "block" || action === "unblock" || (action === "keep" && senders.some((s) => s.blocked))) await writeBlockRule(tx, accountId);
    return { changed: ids.length, skipped };
  });
}

const lockRule = (tx: Queryable, accountId: string) => tx.query("select pg_advisory_xact_lock(hashtext($1))", [`senders-rule:${accountId}`]);

/** Rebuild the rule from the list of blocked senders, turning it back on if it was off or deleted. */
export async function syncBlockRule(db: Db, accountId: string): Promise<void> {
  await db.tx(async (tx) => {
    await lockRule(tx, accountId);
    await writeBlockRule(tx, accountId);
  });
}

/**
 * The one rule that archives mail from blocked senders. It goes through the
 * normal rule engine, so every email it handles is logged and can be undone.
 * It sits above every other rule; with nobody blocked it is removed.
 */
async function writeBlockRule(tx: Queryable, accountId: string): Promise<void> {
  const id = blockRuleId(accountId);
  const blocked = await tx.query<{ email: string }>(
    `select email from senders where mail_account_id = $1 and blocked order by blocked_at, email limit ${MAX_BLOCKED_SENDERS}`,
    [accountId],
  );
  if (blocked.length === 0) {
    await tx.query("delete from rules where id = $1 and mail_account_id = $2", [id, accountId]);
    return;
  }
  const [existing] = await tx.query<{ name: string }>("select name from rules where id = $1", [id]);
  let name = existing?.name ?? BLOCK_RULE_NAME;
  let position: number | undefined;
  if (!existing) {
    const taken = new Set((await tx.query<{ name: string }>("select name from rules where mail_account_id = $1", [accountId])).map((r) => r.name));
    for (let n = 2; taken.has(name); n++) name = `${BLOCK_RULE_NAME} (${n})`;
    position = (await tx.query<{ p: number }>("select coalesce(min(position), 0) - 1 as p from rules where mail_account_id = $1", [accountId]))[0]!.p;
  }
  await upsertRule(tx, accountId, {
    id, name, enabled: true, kind: "standard", instructions: null,
    conditions: { from: blocked.map((s) => s.email).join(", ") },
    matchMode: "all", trustLevel: "auto_reversible",
    actions: [{ type: "label", params: { label: BLOCK_RULE_LABEL } }, { type: "archive" }],
    leadSource: null, position,
  });
}

export type BlockRuleState = { exists: boolean; enabled: boolean; name: string | null; blocked: number; inRule: number };

/** Whether the rule matches the list, so the screen can say when it was turned off or deleted elsewhere. */
export async function getBlockRuleState(db: Queryable, accountId: string): Promise<BlockRuleState> {
  const [rule] = await db.query<{ name: string; enabled: boolean; conditions: { from?: string } }>(
    "select name, enabled, conditions from rules where id = $1 and mail_account_id = $2",
    [blockRuleId(accountId), accountId],
  );
  const n = (await db.query<{ n: number }>("select count(*)::int as n from senders where mail_account_id = $1 and blocked", [accountId]))[0]!.n;
  const inRule = rule?.conditions.from ? rule.conditions.from.split(",").filter((part) => part.trim()).length : 0;
  return { exists: Boolean(rule), enabled: rule?.enabled ?? false, name: rule?.name ?? null, blocked: n, inRule };
}
