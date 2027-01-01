import { randomUUID } from "node:crypto";
import type { FilledField, HeldBack, MatchOrigin } from "@app/core";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";

export * from "./lab-backfill";

/** Test lab storage: dry runs and their per-email results. A dry run writes only here. */

export const LAB_JOB = "lab-dry-run";
export const LAB_MIN_MESSAGES = 10;
export const LAB_MAX_MESSAGES = 200;

export type LabVerdict = "apply" | "ask" | "skip";

export type LabAction = {
  type: string;
  tier: number;
  params: Record<string, string>;
  /** True when a model wrote the text. */
  generated: boolean;
  verdict: LabVerdict;
  reason: string;
  /** The rule that asked for it. Absent in runs made before several rules could match. */
  ruleId?: string;
  ruleName?: string;
  /** It would wait this long before running (after the approval, when it asks). */
  delayMinutes?: number;
  cancelIf?: string[];
  /** Left out: an earlier action covers or contradicts it, the rule already answered, or the AI could not fill it in. */
  dropped?: boolean;
  /** What the AI wrote into its fields. */
  filled?: FilledField[];
};

export type LabMatch = { ruleId: string; ruleName: string; source: LabSource; reason: string; confidence: number; /** For "thread": how the match it continues was made. */ origin?: MatchOrigin };
export type LabSource = "static" | "pattern" | "model" | "thread" | "user";

export type LabCustomEmail = { from: string; fromName?: string; subject: string; body?: string; authPass: boolean };

export type LabTotals = {
  checked: number;
  matched: number;
  /** Matched, and every action would run on its own. */
  wouldRun: number;
  /** At least one action would wait for approval. */
  wouldAsk: number;
  errors: number;
  alreadyHandled: number;
  /** Emails that needed at least one model call. */
  aiEmails: number;
  modelCalls: number;
  tokensIn: number;
  tokensOut: number;
};

export type LabRun = {
  id: string;
  kind: "custom" | "recent";
  ruleScope: "all" | "one";
  ruleId: string | null;
  ruleName: string | null;
  ruleWasOff: boolean;
  messageLimit: number | null;
  /** Set when the run is about this one email of the mailbox. */
  messageId: string | null;
  customEmail: LabCustomEmail | null;
  status: "queued" | "running" | "done" | "failed";
  error: string | null;
  total: number;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  backfillRequestedAt: Date | null;
  totals: LabTotals;
};

export type LabResult = {
  id: string;
  position: number;
  messageId: string | null;
  threadId?: string | null;
  fromEmail: string;
  subject: string;
  receivedAt: Date | null;
  authPass: boolean;
  matched: boolean;
  ruleId: string | null;
  ruleName: string | null;
  source: LabSource | null;
  reason: string;
  confidence: number | null;
  /** Every rule that matched, in rule order. `ruleId` above is the first. */
  matches: LabMatch[];
  /** Rules left out because of where the email stands in its conversation. */
  heldBack?: HeldBack[];
  actions: LabAction[];
  lead: { email: string; name?: string; company?: string; extractedBy: string } | null;
  model: string | null;
  tokensIn: number;
  tokensOut: number;
  modelCalls: number;
  error: string | null;
  hadDecision: boolean;
  backfillAt: Date | null;
};

export type NewLabResult = Omit<LabResult, "id" | "position" | "backfillAt">;

/** For each rule, every email it matched, alone or with others, judged by that rule's own actions. */
export type LabRuleTotal = {
  ruleId: string | null; ruleName: string; matched: number; wouldRun: number; wouldAsk: number;
  /** Of its actions: how many would wait before running, and how many were left out as duplicates or contradictions. */
  delayed: number; dropped: number;
  /** AI tokens of the emails it matched. An email several rules matched counts for each. */
  tokens: number;
};

const TOTALS_SQL = `
  count(*)::int as checked,
  count(*) filter (where matched)::int as matched,
  count(*) filter (where matched and n_ask = 0 and n_apply > 0)::int as would_run,
  count(*) filter (where n_ask > 0)::int as would_ask,
  count(*) filter (where error is not null)::int as errors,
  count(*) filter (where had_decision)::int as already_handled,
  count(*) filter (where model_calls > 0)::int as ai_emails,
  coalesce(sum(model_calls), 0)::int as model_calls,
  coalesce(sum(tokens_in), 0)::int as tokens_in,
  coalesce(sum(tokens_out), 0)::int as tokens_out`;

const RUN_SQL = `select r.*, t.* from lab_runs r
  left join lateral (select ${TOTALS_SQL} from lab_results where run_id = r.id) t on true`;

function toRun(row: any): LabRun {
  return {
    id: row.id, kind: row.kind, ruleScope: row.rule_scope, ruleId: row.rule_id, ruleName: row.rule_name,
    ruleWasOff: row.rule_was_off, messageLimit: row.message_limit, messageId: row.message_id, customEmail: row.custom_email, status: row.status,
    error: row.error, total: row.total, createdAt: row.created_at, startedAt: row.started_at, finishedAt: row.finished_at,
    backfillRequestedAt: row.backfill_requested_at,
    totals: {
      checked: row.checked ?? 0, matched: row.matched ?? 0, wouldRun: row.would_run ?? 0, wouldAsk: row.would_ask ?? 0,
      errors: row.errors ?? 0, alreadyHandled: row.already_handled ?? 0, aiEmails: row.ai_emails ?? 0,
      modelCalls: row.model_calls ?? 0, tokensIn: row.tokens_in ?? 0, tokensOut: row.tokens_out ?? 0,
    },
  };
}

function toResult(row: any): LabResult {
  return {
    id: String(row.id), position: row.position, messageId: row.message_id, threadId: row.thread_id, fromEmail: row.from_email, subject: row.subject,
    receivedAt: row.received_at, authPass: row.auth_pass, matched: row.matched, ruleId: row.rule_id, ruleName: row.rule_name,
    source: row.source, reason: row.reason, confidence: row.confidence, matches: row.matches ?? [], heldBack: row.held_back ?? [], actions: row.actions ?? [], lead: row.lead,
    model: row.model, tokensIn: row.tokens_in, tokensOut: row.tokens_out, modelCalls: row.model_calls, error: row.error,
    hadDecision: row.had_decision, backfillAt: row.backfill_at,
  };
}

export type NewLabRun =
  | { kind: "custom"; email: Required<Pick<LabCustomEmail, "from" | "subject" | "authPass">> & { fromName?: string; body: string }; ruleId?: string | null }
  | { kind: "recent"; limit: number; ruleId?: string | null }
  /** One email of the mailbox. */
  | { kind: "message"; messageId: string; ruleId?: string | null };

/**
 * Save a dry run and queue it for the worker, in one transaction. With a
 * ruleId the run tests that rule alone, treating it as on even if it is off.
 */
export async function createLabRun(db: Db, accountId: string, input: NewLabRun): Promise<{ id: string } | { error: string }> {
  return db.tx(async (tx) => {
    let rule: { id: string; name: string; enabled: boolean } | undefined;
    if (input.ruleId) {
      rule = (await tx.query("select id, name, enabled from rules where id = $1 and mail_account_id = $2", [input.ruleId, accountId]))[0];
      if (!rule) return { error: "That rule no longer exists" };
    }
    const id = `lab_${randomUUID()}`;
    const limit = input.kind === "recent" ? Math.min(LAB_MAX_MESSAGES, Math.max(LAB_MIN_MESSAGES, Math.floor(input.limit))) : null;
    await tx.query(
      `insert into lab_runs (id, mail_account_id, kind, rule_scope, rule_id, rule_name, rule_was_off, message_limit, custom_email, total, message_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        id, accountId, input.kind === "custom" ? "custom" : "recent", rule ? "one" : "all", rule?.id ?? null, rule?.name ?? null, rule ? !rule.enabled : false, limit,
        input.kind === "custom" ? JSON.stringify(input.email) : null, input.kind === "recent" ? 0 : 1,
        input.kind === "message" ? input.messageId : null,
      ],
    );
    await enqueue(tx, { type: LAB_JOB, key: `lab:${id}`, payload: { runId: id }, maxAttempts: 3 });
    return { id };
  });
}

export async function getLabRun(db: Queryable, accountId: string, id: string): Promise<LabRun | null> {
  const row = (await db.query(`${RUN_SQL} where r.id = $1 and r.mail_account_id = $2`, [id, accountId]))[0];
  return row ? toRun(row) : null;
}

export async function listLabRuns(db: Queryable, accountId: string, limit = 50): Promise<LabRun[]> {
  return (await db.query(`${RUN_SQL} where r.mail_account_id = $1 order by r.created_at desc, r.id limit $2`, [accountId, limit])).map(toRun);
}

/** Delete a run and its results. A run still in progress stops at its next email. */
export async function deleteLabRun(db: Db, accountId: string, id: string): Promise<boolean> {
  return db.tx(async (tx) => {
    const rows = await tx.query("delete from lab_runs where id = $1 and mail_account_id = $2 returning id", [id, accountId]);
    if (rows.length === 0) return false;
    await tx.query("delete from jobs where key = $1 and status = 'queued'", [`lab:${id}`]);
    return true;
  });
}

export async function listLabResults(db: Queryable, runId: string): Promise<LabResult[]> {
  return (await db.query("select * from lab_results where run_id = $1 order by position", [runId])).map(toResult);
}

export async function labRuleTotals(db: Queryable, runId: string): Promise<LabRuleTotal[]> {
  const rows = await db.query(
    `select m->>'ruleId' as rule_id, max(m->>'ruleName') as rule_name, count(*)::int as matched,
       count(*) filter (where n.ask = 0 and n.apply > 0)::int as would_run, count(*) filter (where n.ask > 0)::int as would_ask,
       sum(n.delayed)::int as delayed, sum(n.dropped)::int as dropped, coalesce(sum(r.tokens_in + r.tokens_out), 0)::int as tokens
     from lab_results r
     cross join lateral jsonb_array_elements(r.matches) m
     cross join lateral (
       select count(*) filter (where a->>'verdict' = 'ask') as ask, count(*) filter (where a->>'verdict' = 'apply') as apply,
         count(*) filter (where a->>'verdict' <> 'skip' and (a->>'delayMinutes')::int > 0) as delayed, count(*) filter (where a->>'dropped' = 'true') as dropped
       from jsonb_array_elements(r.actions) a where coalesce(a->>'ruleId', r.rule_id) is not distinct from m->>'ruleId') n
     where r.run_id = $1 and r.matched group by 1 order by count(*) desc, max(m->>'ruleName')`,
    [runId],
  );
  return rows.map((row) => ({
    ruleId: row.rule_id, ruleName: row.rule_name ?? "Deleted rule", matched: row.matched, wouldRun: row.would_run, wouldAsk: row.would_ask,
    delayed: row.delayed, dropped: row.dropped, tokens: row.tokens,
  }));
}

/** Record one checked email. Safe to repeat: the position is unique within a run. Returns false if the run was deleted. */
export async function insertLabResult(db: Queryable, runId: string, position: number, r: NewLabResult): Promise<boolean> {
  const count = (verdict: LabVerdict) => r.actions.filter((action) => action.verdict === verdict).length;
  try {
    await db.query(
      `insert into lab_results (run_id, position, message_id, from_email, subject, received_at, auth_pass, matched, rule_id, rule_name,
         source, reason, confidence, actions, lead, n_apply, n_ask, n_skip, model, tokens_in, tokens_out, model_calls, error, had_decision, matches, thread_id, held_back)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27)
       on conflict (run_id, position) do nothing`,
      [
        runId, position, r.messageId, r.fromEmail, r.subject, r.receivedAt, r.authPass, r.matched, r.ruleId, r.ruleName,
        r.source, r.reason, r.confidence, JSON.stringify(r.actions), r.lead ? JSON.stringify(r.lead) : null,
        count("apply"), count("ask"), count("skip"), r.model, r.tokensIn, r.tokensOut, r.modelCalls, r.error, r.hadDecision, JSON.stringify(r.matches),
        r.threadId ?? null, r.heldBack?.length ? JSON.stringify(r.heldBack) : null,
      ],
    );
    return true;
  } catch (error: any) {
    if (error?.code === "23503") return false; // the run was deleted while it was running
    throw error;
  }
}

export async function startLabRun(db: Queryable, id: string, total?: number): Promise<void> {
  await db.query(
    "update lab_runs set status = 'running', started_at = coalesce(started_at, now()), total = coalesce($2, total), error = null where id = $1",
    [id, total ?? null],
  );
}

/** Close a run. The typed email's body is dropped: results keep sender and subject only. */
export async function finishLabRun(db: Queryable, id: string, error?: string): Promise<void> {
  await db.query(
    `update lab_runs set status = $2, error = $3, finished_at = now(),
       custom_email = case when custom_email is null then null else custom_email - 'body' end where id = $1`,
    [id, error ? "failed" : "done", error ? error.slice(0, 1000) : null],
  );
}
