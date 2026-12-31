import { analyseRules, conversationNotes, explainRules, isFirst, sharedMail, userTookPart, type CheckField, type HeldBack, type MatchOrigin, type Message, type OverlapFinding, type Rule, type RuleStep, type SharedMail } from "@app/core";
import { senderCategoryName } from "./category-assign";
import { coldRuleId } from "./cold-email";
import { conversationSource } from "./conversation";
import type { Queryable } from "./db";
import { managedRule, type ManagedRule } from "./managed-rules";
import { mailReaderFor } from "./mail-reader";
import { listPatterns, listRules, type MailAccount } from "./repo";
import { listRulesForMatching, listRuleSets, type RuleSet } from "./rule-sets";

/** How far back "this rule has matched nothing" looks, and how much mail must have been handled for that to mean anything. */
export const QUIET_DAYS = 30;
export const QUIET_MIN_EMAILS = 20;

export type OrderReport = {
  rules: { rule: Rule; set: RuleSet | null; /** In the sample of recent emails. */ matches: number; lastMatch: Date | null }[];
  findings: OverlapFinding[];
  shared: SharedMail[];
  quiet: { ruleId: string; lastMatch: Date | null }[];
  /** Emails looked at for `shared`, and the period they span. */
  sample: { emails: number; oldest: Date | null };
  /** Emails handled in the last QUIET_DAYS days. Below QUIET_MIN_EMAILS, `quiet` is left empty. */
  handledRecently: number;
};

/** What the rules prove about each other, and what happened on the account's last `limit` emails. Reads stored decisions only, no mailbox. */
export async function ruleOrderReport(db: Queryable, accountId: string, limit = 500): Promise<OrderReport> {
  const rules = await listRules(db, accountId);
  const patterns = await listPatterns(db, accountId);
  const { sets } = await listRuleSets(db, accountId);
  const setOf = new Map(sets.flatMap((set) => set.rules.map((rule) => [rule.id, set] as const)));

  const emails = await db.query<{ from_email: string; subject: string; created_at: Date; rule_ids: string[] | null }>(
    `select d.from_email, d.subject, d.created_at,
       (select array_agg(m.rule_id order by m.position) from decision_matches m where m.decision_id = d.id and m.rule_id is not null) as rule_ids
     from decisions d where d.mail_account_id = $1 and (d.status <> 'skipped' or d.rule_name is not null)
     order by d.created_at desc limit $2`,
    [accountId, limit],
  );
  const handled = emails.map((row) => ({ fromEmail: row.from_email, subject: row.subject, ruleIds: row.rule_ids ?? [] }));

  const last = await db.query<{ rule_id: string; at: Date }>(
    "select m.rule_id, max(d.created_at) as at from decision_matches m join decisions d on d.id = m.decision_id where d.mail_account_id = $1 and m.rule_id is not null group by m.rule_id",
    [accountId],
  );
  const lastMatch = new Map(last.map((row) => [row.rule_id, row.at]));
  const [recent] = await db.query<{ n: number }>(
    "select count(*)::int as n from decisions where mail_account_id = $1 and (status <> 'skipped' or rule_name is not null) and created_at >= now() - make_interval(days => $2)",
    [accountId, QUIET_DAYS],
  );
  // Only rules that have been on, as they are now, for the whole period can be called quiet.
  const settled = await db.query<{ id: string }>(
    `select r.id from rules r where r.mail_account_id = $1 and r.enabled and r.created_at < now() - make_interval(days => $2)
       and not exists (select 1 from rule_versions v where v.mail_account_id = $1 and v.rule_id = r.id
                       and v.change in ('created', 'edited', 'turned_on', 'restored') and v.created_at >= now() - make_interval(days => $2))`,
    [accountId, QUIET_DAYS],
  );
  const cutoff = Date.now() - QUIET_DAYS * 86_400_000;
  const quiet = (recent!.n >= QUIET_MIN_EMAILS ? settled : [])
    .filter((row) => !setOf.has(row.id) && (lastMatch.get(row.id)?.getTime() ?? 0) < cutoff)
    .map((row) => ({ ruleId: row.id, lastMatch: lastMatch.get(row.id) ?? null }));

  return {
    rules: rules.map((rule) => ({ rule, set: setOf.get(rule.id) ?? null, matches: handled.filter((email) => email.ruleIds.includes(rule.id)).length, lastMatch: lastMatch.get(rule.id) ?? null })),
    // A set that is switched off now takes its rules out of the picture; one on a schedule leaves them in, but unreliable.
    findings: analyseRules(
      rules.filter((rule) => setOf.get(rule.id)?.enabled !== false).map((rule) => ({ rule, setId: setOf.get(rule.id)?.id ?? null, setMayBeOff: Boolean(setOf.get(rule.id)?.schedule), ownCheck: rule.id === coldRuleId(accountId) })),
      patterns,
    ),
    shared: sharedMail(handled, rules.filter((rule) => setOf.get(rule.id)?.enabled !== false), patterns),
    quiet,
    sample: { emails: emails.length, oldest: emails.at(-1)?.created_at ?? null },
    handledRecently: recent!.n,
  };
}

export type StoredMatch = { ruleId: string | null; ruleName: string; source: string; reason: string; confidence: number | null; /** For source "thread": how the match it continues was made. */ origin: MatchOrigin | null };
export type EmailExplanation = {
  decision: { id: string; threadId: string; fromEmail: string; subject: string; status: string; reason: string; ruleName: string | null; at: Date; usedAi: boolean };
  /** What matched when the email was handled. */
  stored: StoredMatch[];
  /** Rules that were left out then because of where the email stood in its conversation. */
  heldBack: HeldBack[];
  /** Where it stands in its conversation. Null: it could not be found out. */
  place: { first: boolean | null; userTookPart: boolean | null };
  /** The rules as they are now, each checked against the email. */
  steps: (RuleStep & { /** Changed after the email was handled. */ changedSince: boolean; /** The set that keeps it off right now. */ offBecauseOf: string | null; managed: ManagedRule | null })[];
  /** Null when the email was read. Otherwise why only its sender and subject could be checked. */
  unreadable: string | null;
  /** The email was sent by the account's owner; rules never look at those. */
  outbound: boolean;
};

/**
 * Why each rule matched an email or not: the stored decision beside a fresh
 * check of the fixed conditions. The mailbox is only read, and no model is
 * called: where the AI decides, only what it said at the time can be shown.
 */
export async function explainEmail(db: Queryable, account: MailAccount, messageId: string, env: Record<string, string | undefined> = process.env): Promise<EmailExplanation | null> {
  const [decision] = await db.query("select * from decisions where mail_account_id = $1 and message_id = $2", [account.id, messageId]);
  if (!decision) return null;
  const at: Date = decision.reprocessed_at ?? decision.created_at;
  const stored = await db.query("select rule_id, rule_name, source, reason, confidence, origin from decision_matches where decision_id = $1 order by position", [decision.id]);

  let message: Message;
  let unreadable: string | null = null;
  const missing: CheckField[] = [];
  try {
    message = await mailReaderFor(db, account, env).getMessage(messageId);
  } catch (error) {
    console.error("[explain]", error instanceof Error ? error.message : error);
    unreadable = "The email could not be opened. It may have been deleted from the mailbox, or the mailbox could not be reached.";
    missing.push("to", "cc", "body", "mailType", "calendar", "attachment");
    message = {
      id: messageId, threadId: decision.thread_id, from: { email: decision.from_email }, to: [], subject: decision.subject, bodyText: "",
      receivedAt: decision.received_at ?? decision.created_at, isOutbound: false, authPass: false,
    };
  }
  // The category is the app's own record, so it is known even when the email is gone.
  const category = await senderCategoryName(db, account.id, message.from.email);
  if (category) message = { ...message, senderCategory: category };

  message = { ...message, conversation: conversationSource(db, account.id, message, { getThread: async (id) => mailReaderFor(db, account, env).getThread(id) }) };

  const all = await listRules(db, account.id);
  const active = new Map((await listRulesForMatching(db, account.id)).map((rule) => [rule.id, rule]));
  const { sets } = await listRuleSets(db, account.id);
  const changed = await db.query<{ rule_id: string }>("select distinct rule_id from rule_versions where mail_account_id = $1 and created_at > $2 and change not in ('existing', 'digest_added', 'digest_removed')", [account.id, at]);
  const changedIds = new Set(changed.map((row) => row.rule_id));

  return {
    decision: {
      id: decision.id, threadId: decision.thread_id, fromEmail: decision.from_email, subject: decision.subject, status: decision.status, reason: decision.reason,
      ruleName: decision.rule_name, at, usedAi: Boolean(decision.model),
    },
    stored: stored.map((row) => ({ ruleId: row.rule_id, ruleName: row.rule_name, source: row.source, reason: row.reason, confidence: row.confidence, origin: row.origin })),
    heldBack: decision.held_back ?? [],
    place: { first: await isFirst(message), userTookPart: await userTookPart(message) },
    steps: explainRules(message, [...active.values()], await listPatterns(db, account.id), missing, [coldRuleId(account.id)], await conversationNotes(message, [...active.values()])).map((step) => {
      const own = all.find((rule) => rule.id === step.rule.id)!;
      return {
        ...step, rule: own, changedSince: changedIds.has(own.id), managed: managedRule(account.id, own.id),
        offBecauseOf: own.enabled && !step.rule.enabled ? (sets.find((set) => set.rules.some((rule) => rule.id === own.id))?.name ?? null) : null,
      };
    }),
    unreadable,
    outbound: message.isOutbound,
  };
}
