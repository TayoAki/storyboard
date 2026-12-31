import type { Queryable } from "../db";
import { JOB_OWNED } from "./queries";

export type FailedJob = {
  kind: "job";
  id: string;
  type: string;
  attempts: number;
  max_attempts: number;
  error: string | null;
  at: string | null;
  /** The email and action the job was about, when they can be found. */
  decision_id: string | null;
  subject: string | null;
  from_email: string | null;
  message_id: string | null;
  action_type: string | null;
  action_params: Record<string, string> | null;
};

export type FailedAction = {
  kind: "action";
  id: string;
  decision_id: string;
  type: string;
  tier: number;
  params: Record<string, string>;
  /** failed, or unknown (an outbound send that was interrupted and may have gone out). */
  status: string;
  error: string | null;
  /** How many times the worker tried, from the job that ran it. Null when no job is on record. */
  attempts: number | null;
  subject: string;
  from_email: string;
  /** The rule that asked for the action. */
  rule_id: string | null;
  rule_name: string | null;
  /** Every rule that matched the email, in rule order. */
  matched_rules: string[];
  /** When a delayed action was due. */
  run_at: string | null;
  at: string;
};

export type Failures = { jobs: FailedJob[]; actions: FailedAction[] };

const iso = (value: unknown): string | null => (value == null ? null : new Date(value as string).toISOString());

/** Everything that needs a human because it broke: jobs that ran out of tries, and actions that failed or are unconfirmed. */
export async function listFailures(db: Queryable, accountId: string, limit = 100): Promise<Failures> {
  const jobs = await db.query(
    `select j.id, j.type, j.attempts, j.max_attempts, j.last_error as error, j.finished_at as at,
            j.payload->>'messageId' as payload_message_id,
            a.type as action_type, a.params as action_params,
            d.id as decision_id, d.subject, d.from_email, d.message_id
     from jobs j
     left join actions_log a on a.id = j.payload->>'actionId'
     left join decisions d on d.id = a.decision_id
       or (a.id is null and d.mail_account_id = j.payload->>'accountId' and d.message_id = j.payload->>'messageId')
     where j.status = 'dead' and ${JOB_OWNED}
     order by j.finished_at desc nulls last, j.id desc limit $2`,
    [accountId, limit],
  );
  const actions = await db.query(
    `select a.id, a.decision_id, a.type, a.tier, a.params, a.status, a.error,
            d.subject, d.from_email, coalesce(a.rule_name, d.rule_name) as rule_name, a.rule_id, a.run_at,
            (select coalesce(json_agg(m.rule_name order by m.position), '[]'::json) from decision_matches m where m.decision_id = d.id) as matched_rules,
            coalesce(a.applied_at, a.run_at, d.created_at) as at,
            (select max(j.attempts) from jobs j
              where j.payload->>'actionId' = a.id or j.key = 'msg:' || d.mail_account_id || ':' || d.message_id) as attempts
     from actions_log a join decisions d on d.id = a.decision_id
     where d.mail_account_id = $1 and a.status in ('failed', 'unknown')
     order by d.created_at desc, a.position limit $2`,
    [accountId, limit],
  );
  return {
    jobs: jobs.map(({ payload_message_id, ...job }) => ({
      ...job, kind: "job" as const, id: String(job.id), at: iso(job.at), message_id: job.message_id ?? payload_message_id ?? null,
    })),
    actions: actions.map((action) => ({ ...action, kind: "action" as const, run_at: iso(action.run_at), at: iso(action.at)!, attempts: action.attempts == null ? null : Number(action.attempts) })),
  };
}
