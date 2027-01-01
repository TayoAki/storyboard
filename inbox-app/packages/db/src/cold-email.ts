import { randomUUID } from "node:crypto";
import { coldAccuracy, type RuleAction, type TrustLevel } from "@app/core";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";
import { rowToRule, upsertRule } from "./repo";
import { reorderRules, writeRuleOrder } from "./rule-admin";

/**
 * The cold-email filter. It is one ordinary rule with a fixed id: its place in
 * the order, whether it is on and what it does are read from that rule and
 * nowhere else, so the rules screen and this feature cannot disagree.
 */

export const coldRuleId = (accountId: string) => `rule_cold_email_${accountId}`;
export const COLD_RULE_NAME = "Cold email";
export const COLD_LABEL = "Cold email";
/** What the rules screen shows as the rule's description. The user may reword it; the check passes their words to the model. */
export const COLD_INSTRUCTIONS = "Unsolicited outreach from someone I have never dealt with: sales pitches, recruiters, link and partnership requests";
export const COLD_REVERT_JOB = "cold-email-revert";

export type ColdMode = "label" | "archive" | "ask";

const modeRule = (mode: ColdMode, label: string): { trustLevel: TrustLevel; actions: RuleAction[] } => ({
  trustLevel: mode === "ask" ? "suggest" : "auto_reversible",
  actions: [{ type: "label", params: { label } }, ...(mode === "label" ? [] : [{ type: "archive" as const }])],
});

function modeOf(rule: { trustLevel: TrustLevel; actions: RuleAction[] }): ColdMode | null {
  const types = rule.actions.map((action) => action.type).sort().join(",");
  if (rule.actions.some((action) => action.delayMinutes)) return null;
  if (rule.trustLevel === "suggest" && types === "archive,label") return "ask";
  if (rule.trustLevel === "suggest") return null;
  return types === "label" ? "label" : types === "archive,label" ? "archive" : null;
}

export type ColdFilter = {
  on: boolean;
  /** Null when the rule was never made, or was changed on the rules screen into something the three modes do not cover. */
  mode: ColdMode | null;
  exists: boolean;
  ruleId: string;
  ruleName: string;
  /** Place in the list of rules, from 1. */
  place: number | null;
  rules: number;
};

export async function getColdFilter(db: Queryable, accountId: string): Promise<ColdFilter> {
  const rules = (await db.query("select * from rules where mail_account_id = $1 order by position, created_at", [accountId])).map(rowToRule);
  const index = rules.findIndex((rule) => rule.id === coldRuleId(accountId));
  const rule = rules[index];
  return { on: rule?.enabled ?? false, mode: rule ? modeOf(rule) : null, exists: Boolean(rule), ruleId: coldRuleId(accountId), ruleName: rule?.name ?? COLD_RULE_NAME, place: rule ? index + 1 : null, rules: rules.length };
}

/**
 * Turn the filter on or off, or choose what it does. A new rule goes above the
 * first rule the AI decides: a pitch often looks like a question to answer, and
 * the first match wins. Rules with fixed conditions stay above it. Later
 * changes keep its place, name, wording and conditions.
 */
export async function setColdFilter(db: Db, accountId: string, input: { on: boolean; mode?: ColdMode }): Promise<void> {
  const id = coldRuleId(accountId);
  await db.tx(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(hashtext($1))", [`cold-rule:${accountId}`]);
    const [row] = await tx.query("select * from rules where id = $1 and mail_account_id = $2 for update", [id, accountId]);
    if (!row) {
      if (!input.on) return;
      const taken = new Set((await tx.query<{ name: string }>("select name from rules where mail_account_id = $1", [accountId])).map((r) => r.name));
      let name = COLD_RULE_NAME;
      for (let n = 2; taken.has(name); n++) name = `${COLD_RULE_NAME} (${n})`;
      await upsertRule(tx, accountId, { id, name, enabled: true, kind: "standard", instructions: COLD_INSTRUCTIONS, conditions: {}, matchMode: "all", leadSource: null, ...modeRule(input.mode ?? "label", COLD_LABEL) });
      const rules = (await tx.query("select * from rules where mail_account_id = $1 and id <> $2 order by position, created_at", [accountId, id])).map(rowToRule);
      const before = rules.findIndex((rule) => rule.kind === "standard" && Boolean(rule.instructions?.trim()));
      if (before >= 0) await writeRuleOrder(tx, accountId, [...rules.slice(0, before), { id }, ...rules.slice(before)].map((rule) => rule.id));
      return;
    }
    const rule = rowToRule(row);
    const label = rule.actions.find((action) => action.type === "label")?.params?.label || COLD_LABEL;
    const change = input.mode && input.mode !== modeOf(rule) ? modeRule(input.mode, label) : { trustLevel: rule.trustLevel, actions: rule.actions };
    await tx.query("update rules set enabled = $2, trust_level = $3, actions = $4 where id = $1", [id, input.on, change.trustLevel, JSON.stringify(change.actions)]);
  });
}

/** Move the filter's rule to the top or the bottom of the list. Any other place is set on the rules screen. */
export async function placeColdFilter(db: Db, accountId: string, place: "first" | "last"): Promise<boolean> {
  const ids = (await db.query<{ id: string }>("select id from rules where mail_account_id = $1 order by position, created_at", [accountId])).map((row) => row.id);
  const id = coldRuleId(accountId);
  if (!ids.includes(id)) return false;
  const rest = ids.filter((other) => other !== id);
  return reorderRules(db, accountId, place === "first" ? [id, ...rest] : [...rest, id]);
}

// ---- facts for the check ----------------------------------------------------

export type ColdRecords = { allowed: boolean; kept: boolean; category: string | null; writtenTo: string | null; sendsLeads: boolean };

/** What the app's own records say about a sender. `domain` is set only for a company domain, and widens "written to" to colleagues. */
export async function coldRecords(db: Queryable, accountId: string, email: string, domain: string | null): Promise<ColdRecords> {
  const [row] = await db.query(
    `select exists (select 1 from cold_email_allowed where mail_account_id = $1 and email = $2) as allowed,
       (select s.status = 'kept' from senders s where s.mail_account_id = $1 and s.email = $2) as kept,
       (select c.name from senders s join sender_category_assignments a on a.sender_id = s.id and a.source in ('user', 'rule') join sender_categories c on c.id = a.category_id
          where s.mail_account_id = $1 and s.email = $2) as category,
       (select w.email from (
          select lower(contact_email) as email from reply_threads where mail_account_id = $1 and last_outbound_message_id is not null
          union all select email from leads_contacted where mail_account_id = $1) w
        where w.email = $2 or ($3::text is not null and split_part(w.email, '@', 2) = $3) order by w.email = $2 desc limit 1) as written_to,
       exists (select 1 from rules r, jsonb_array_elements_text(coalesce(r.lead_source->'trustedSenders', '[]')) t(entry)
          where r.mail_account_id = $1 and r.enabled and r.kind = 'lead_source' and (lower(t.entry) = $2 or (t.entry like '@%' and right($2, length(t.entry)) = lower(t.entry)))) as sends_leads`,
    [accountId, email, domain],
  );
  return { allowed: row.allowed, kept: Boolean(row.kept), category: row.category, writtenTo: row.written_to, sendsLeads: row.sends_leads };
}

export type EarlierVerdict = { kind: "marked" } | { kind: "judged"; confidence: number; reasons: string[]; coldKind: string | null };

/**
 * An answer already given about this sender: the user marked them as cold, or
 * the AI judged an earlier email cold and nobody disagreed (by correcting it,
 * or by rejecting or undoing what the filter did).
 */
export async function earlierColdVerdict(db: Queryable, accountId: string, email: string, messageId: string): Promise<EarlierVerdict | null> {
  const [row] = await db.query(
    `select c.*, exists (select 1 from actions_log a where a.id = any(c.action_ids) and a.status in ('rejected', 'undone')) as refused
     from cold_email_checks c where c.mail_account_id = $1 and c.sender_email = $2 and c.message_id <> $3 and (c.correction is not null or c.decided_by = 'model')
     order by coalesce(c.corrected_at, c.created_at) desc limit 1`,
    [accountId, email, messageId],
  );
  if (!row) return null;
  if (row.correction === "cold") return { kind: "marked" };
  if (row.correction || row.verdict !== "cold" || row.refused) return null;
  return { kind: "judged", confidence: row.confidence ?? 0, reasons: row.reasons, coldKind: row.kind };
}

export type NewColdCheck = {
  accountId: string; messageId: string; decisionId: string | null; email: string; name: string | null; subject: string;
  verdict: "cold" | "not_cold"; decidedBy: "fixed" | "model" | "earlier" | "user"; code: string | null; kind: string | null;
  reasons: string[]; confidence: number | null; model: string | null; acted: boolean;
};

/** Record a verdict. A second run for the same email replaces the first, but never a correction. */
export async function recordColdCheck(db: Queryable, check: NewColdCheck): Promise<void> {
  const actions = check.decisionId && check.acted
    ? (await db.query<{ id: string }>("select id from actions_log where decision_id = $1 and rule_id = $2 order by position", [check.decisionId, coldRuleId(check.accountId)])).map((row) => row.id)
    : [];
  await db.query(
    `insert into cold_email_checks as c (id, mail_account_id, message_id, decision_id, sender_email, sender_name, subject, verdict, decided_by, code, kind, reasons, confidence, model, acted, action_ids)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     on conflict (mail_account_id, message_id) do update set decision_id = excluded.decision_id, verdict = excluded.verdict, decided_by = excluded.decided_by, code = excluded.code,
       kind = excluded.kind, reasons = excluded.reasons, confidence = excluded.confidence, model = excluded.model, acted = excluded.acted, action_ids = excluded.action_ids
     where c.correction is null`,
    [
      `cold_${randomUUID()}`, check.accountId, check.messageId, check.decisionId, check.email, check.name, check.subject.slice(0, 500), check.verdict, check.decidedBy,
      check.code, check.kind, check.reasons, check.confidence, check.model, check.acted, actions,
    ],
  );
}

// ---- corrections ------------------------------------------------------------

const queueRevert = (tx: Queryable, accountId: string, email: string) =>
  enqueue(tx, { type: COLD_REVERT_JOB, key: `${COLD_REVERT_JOB}:${accountId}:${randomUUID()}`, payload: { accountId, email } });

/**
 * The user's own answer for one verdict.
 * - Not cold: the sender is never judged again, and what the filter did to
 *   every email from them is undone by the worker.
 * - Cold: remembered for their next email. This email is left as it is.
 */
export async function correctColdCheck(db: Db, accountId: string, id: string, cold: boolean): Promise<{ email: string } | null> {
  return db.tx(async (tx) => {
    const [check] = await tx.query<{ sender_email: string }>("select sender_email from cold_email_checks where id = $1 and mail_account_id = $2 for update", [id, accountId]);
    if (!check) return null;
    const email = check.sender_email;
    if (cold) {
      await tx.query("delete from cold_email_allowed where mail_account_id = $1 and email = $2", [accountId, email]);
      await tx.query("update cold_email_checks set correction = case when verdict = 'cold' then null else 'cold' end, corrected_at = case when verdict = 'cold' then null else now() end where id = $1", [id]);
    } else {
      await tx.query("insert into cold_email_allowed (id, mail_account_id, email, source) values ($1, $2, $3, 'correction') on conflict do nothing", [`cok_${randomUUID()}`, accountId, email]);
      await tx.query("update cold_email_checks set correction = 'not_cold', corrected_at = now() where mail_account_id = $1 and sender_email = $2 and verdict = 'cold' and correction is null", [accountId, email]);
      await tx.query("update cold_email_checks set correction = null, corrected_at = null where mail_account_id = $1 and sender_email = $2 and correction = 'cold'", [accountId, email]);
      await queueRevert(tx, accountId, email);
    }
    return { email };
  });
}

/** Every action the filter took on a sender's mail that the user has since said was wrong. */
export async function coldActionsToRevert(db: Queryable, accountId: string, email: string): Promise<{ id: string; status: string; undoable: boolean }[]> {
  return db.query(
    `select a.id, a.status, (a.inverse is not null and a.undone_at is null) as undoable from cold_email_checks c join actions_log a on a.id = any(c.action_ids)
     where c.mail_account_id = $1 and c.sender_email = $2 and c.correction = 'not_cold' order by c.created_at, a.position desc`,
    [accountId, email],
  );
}

export type AllowedSender = { id: string; email: string; source: "correction" | "added"; createdAt: Date };

export async function listColdAllowed(db: Queryable, accountId: string): Promise<AllowedSender[]> {
  const rows = await db.query("select * from cold_email_allowed where mail_account_id = $1 order by created_at desc, email limit 2000", [accountId]);
  return rows.map((row) => ({ id: row.id, email: row.email, source: row.source, createdAt: row.created_at }));
}

export async function addColdAllowed(db: Queryable, accountId: string, email: string): Promise<boolean> {
  return (await db.query("insert into cold_email_allowed (id, mail_account_id, email, source) values ($1, $2, $3, 'added') on conflict do nothing returning id", [`cok_${randomUUID()}`, accountId, email.trim().toLowerCase()])).length > 0;
}

/** Judge this sender again from now on. */
export async function removeColdAllowed(db: Queryable, accountId: string, id: string): Promise<boolean> {
  return (await db.query("delete from cold_email_allowed where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length > 0;
}

// ---- results ----------------------------------------------------------------

export type ColdCheck = {
  id: string; messageId: string; decisionId: string | null; email: string; name: string | null; subject: string;
  verdict: "cold" | "not_cold"; decidedBy: NewColdCheck["decidedBy"]; code: string | null; kind: string | null; reasons: string[]; confidence: number | null; model: string | null;
  acted: boolean; correction: "cold" | "not_cold" | null; correctedAt: Date | null; createdAt: Date;
  actions: { id: string; type: string; status: string; params: Record<string, string>; undoable: boolean }[];
};

const CHECK_SELECT = `select c.*, coalesce((select json_agg(json_build_object('id', a.id, 'type', a.type, 'status', a.status, 'params', a.params, 'undoable', a.status = 'applied' and a.inverse is not null) order by a.position)
  from actions_log a where a.id = any(c.action_ids)), '[]'::json) as actions from cold_email_checks c`;

const toCheck = (row: any): ColdCheck => ({
  id: row.id, messageId: row.message_id, decisionId: row.decision_id, email: row.sender_email, name: row.sender_name, subject: row.subject, verdict: row.verdict,
  decidedBy: row.decided_by, code: row.code, kind: row.kind, reasons: row.reasons, confidence: row.confidence, model: row.model, acted: row.acted,
  correction: row.correction, correctedAt: row.corrected_at, createdAt: row.created_at, actions: row.actions,
});

export type ColdView = "cold" | "not_cold" | "corrected" | "all";
const VIEW_WHERE: Record<ColdView, string> = {
  cold: "c.verdict = 'cold'",
  not_cold: "c.verdict = 'not_cold' and c.decided_by <> 'fixed'",
  corrected: "c.correction is not null",
  all: "true",
};

export async function listColdChecks(db: Queryable, accountId: string, opts: { view?: ColdView; page?: number; pageSize?: number; email?: string } = {}): Promise<{ checks: ColdCheck[]; total: number }> {
  const size = Math.min(200, Math.max(1, opts.pageSize ?? 25));
  const where = `c.mail_account_id = $1 and ($2::text is null or c.sender_email = $2) and ${VIEW_WHERE[opts.view ?? "all"]}`;
  const args = [accountId, opts.email?.toLowerCase() ?? null];
  const [count] = await db.query<{ n: number }>(`select count(*)::int as n from cold_email_checks c where ${where}`, args);
  const rows = await db.query(`${CHECK_SELECT} where ${where} order by c.created_at desc, c.id limit ${size} offset ${(Math.max(1, opts.page ?? 1) - 1) * size}`, args);
  return { total: count!.n, checks: rows.map(toCheck) };
}

export async function getColdCheck(db: Queryable, accountId: string, id: string): Promise<{ check: ColdCheck; allowed: boolean; senderId: string | null } | null> {
  const [row] = await db.query(`${CHECK_SELECT} where c.id = $1 and c.mail_account_id = $2`, [id, accountId]);
  if (!row) return null;
  const [about] = await db.query(
    "select exists (select 1 from cold_email_allowed where mail_account_id = $1 and email = $2) as allowed, (select id from senders where mail_account_id = $1 and email = $2) as sender_id",
    [accountId, row.sender_email],
  );
  return { check: toCheck(row), allowed: about.allowed, senderId: about.sender_id };
}

export type ColdStats = { cold: number; notCold: number; wronglyCold: number; missed: number; fixed: number; accuracy: ReturnType<typeof coldAccuracy> };

/** Counts since the start. `cold` and `notCold` are the AI's own verdicts; emails settled by a fact are in `fixed`. */
export async function coldStats(db: Queryable, accountId: string): Promise<ColdStats> {
  const [row] = await db.query(
    `select count(*) filter (where decided_by = 'model' and verdict = 'cold')::int as cold, count(*) filter (where decided_by = 'model' and verdict = 'not_cold')::int as not_cold,
       count(*) filter (where decided_by = 'model' and verdict = 'cold' and correction = 'not_cold')::int as wrongly_cold,
       count(*) filter (where decided_by = 'model' and verdict = 'not_cold' and correction = 'cold')::int as missed,
       count(*) filter (where decided_by = 'fixed')::int as fixed
     from cold_email_checks where mail_account_id = $1`,
    [accountId],
  );
  const tally = { cold: row.cold, notCold: row.not_cold, wronglyCold: row.wrongly_cold, missed: row.missed };
  return { ...tally, fixed: row.fixed, accuracy: coldAccuracy(tally) };
}

/** The newest email of each recent conversation the filter took from a sender, for looking at again once the user has said it is not cold. */
export async function coldConversations(db: Queryable, accountId: string, email: string): Promise<{ messageId: string; threadId: string }[]> {
  const rows = await db.query(
    `select distinct on (d.thread_id) d.thread_id, d.message_id from cold_email_checks c join decisions d on d.mail_account_id = c.mail_account_id and d.message_id = c.message_id
     where c.mail_account_id = $1 and c.sender_email = $2 and c.verdict = 'cold' and c.created_at > now() - interval '30 days' order by d.thread_id, d.created_at desc limit 20`,
    [accountId, email],
  );
  return rows.map((row) => ({ messageId: row.message_id, threadId: row.thread_id }));
}
