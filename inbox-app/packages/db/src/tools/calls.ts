import { randomUUID } from "node:crypto";
import { buildArguments } from "@app/core";
import { bulkDecide } from "../activity/commands";
import { actorProblem, currentActor } from "../actor";
import type { Db, Queryable } from "../db";
import { enqueue } from "../queue";
import { getDefinition, TOOL_JOBS, type ToolResult } from "./connections";
import { callDigest } from "./digest";

/**
 * Every use of a connected tool. A call is written down exactly as it would
 * be sent, a person approves that very text (by its digest), and the worker
 * sends that text and no other.
 */

export type CallStatus = "waiting" | "blocked" | "approved" | "sending" | "done" | "tool_error" | "failed" | "unknown" | "rejected";
export const CALL_STATUSES: readonly CallStatus[] = ["waiting", "blocked", "approved", "sending", "done", "tool_error", "failed", "unknown", "rejected"];
export type ToolCall = {
  id: string; status: CallStatus; problem: string | null; connectionId: string | null; toolId: string | null; stepId: string | null; actionId: string | null; decisionId: string | null;
  connectionName: string; url: string; toolName: string; argumentsText: string; digest: string; aiFields: string[];
  approvedBy: string | null; approvedAt: Date | null; attempts: number; result: string | null; error: string | null; httpStatus: number | null; durationMs: number | null; sample: boolean; createdAt: Date; finishedAt: Date | null;
  /** Who has approved a call that still waits for a second person. */
  approvedFirst: string[];
  /** The email and the rule behind it. Null for one tried by hand. */
  email: { from: string; subject: string; ruleName: string | null; runAt: Date | null } | null;
};
/** Calls that may leave in one day, for the whole mailbox. */
export const CALLS_PER_DAY = 500;
export const MAX_WAITING_TRIES = 20;

// A call whose worker died while sending is settled by its action, or by its own job.
const SELECT = `select c.*, case when c.status = 'sending' and a.status = 'unknown' then 'unknown' else c.status end as shown_status, a.decision_id, a.run_at, d.from_email, d.subject, coalesce(a.rule_name, d.rule_name) as rule_name,
  array(select t.user_name from team_approvals t where t.action_id = c.action_id and t.decision = 'approve' and not t.final order by t.at) as approved_first
  from tool_calls c left join actions_log a on a.id = c.action_id left join decisions d on d.id = a.decision_id`;
const toCall = (row: any): ToolCall => ({
  id: row.id, status: row.shown_status, problem: row.problem, connectionId: row.connection_id, toolId: row.tool_id, stepId: row.step_id, actionId: row.action_id, decisionId: row.decision_id,
  connectionName: row.connection_name, url: row.url, toolName: row.tool_name, argumentsText: row.arguments_text, digest: row.digest, aiFields: row.ai_fields,
  approvedBy: row.approved_by, approvedAt: row.approved_at, attempts: row.attempts, result: row.result_text, error: row.error, httpStatus: row.http_status, durationMs: row.duration_ms, sample: row.sample, createdAt: row.created_at, finishedAt: row.finished_at, approvedFirst: row.status === "waiting" ? row.approved_first : [],
  email: row.action_id && row.decision_id ? { from: row.from_email, subject: row.subject, ruleName: row.rule_name, runAt: row.run_at } : null,
});

export async function getToolCall(db: Queryable, accountId: string, id: string): Promise<ToolCall | null> {
  const [row] = await db.query(`${SELECT} where c.mail_account_id = $1 and c.id = $2`, [accountId, id]);
  return row ? withProblem(db, row) : null;
}
/** A waiting call with the reason it could not be sent as things stand, so the screen says it before anyone presses the button. */
const withProblem = async (db: Queryable, row: any): Promise<ToolCall> => ({ ...toCall(row), ...(row.status === "waiting" && !row.sample ? { problem: await whyNot(db, row) } : {}) });
export type CallFilter = { status?: CallStatus; connectionId?: string; toolId?: string; stepId?: string; origin?: "rule" | "hand"; limit?: number; offset?: number };
export async function listToolCalls(db: Queryable, accountId: string, filter: CallFilter = {}): Promise<{ calls: ToolCall[]; total: number }> {
  const where = `c.mail_account_id = $1 and ($2::text is null or c.status = $2) and ($3::text is null or c.connection_id = $3) and ($4::text is null or c.tool_id = $4) and ($5::text is null or c.step_id = $5)
    and ($6::text is null or ($6 = 'rule') = (c.action_id is not null))`;
  const args = [accountId, filter.status ?? null, filter.connectionId ?? null, filter.toolId ?? null, filter.stepId ?? null, filter.origin ?? null];
  const rows = await db.query(`${SELECT} where ${where} order by c.created_at desc, c.id limit $7 offset $8`, [...args, Math.min(100, filter.limit ?? 25), filter.offset ?? 0]);
  const [count] = await db.query<{ n: number }>(`select count(*)::int as n from tool_calls c where ${where}`, args);
  return { calls: rows.map(toCall), total: count?.n ?? 0 };
}
/** What waits for a person, oldest first. */
export async function listWaitingCalls(db: Queryable, accountId: string): Promise<ToolCall[]> {
  const rows = await db.query(`${SELECT} where c.mail_account_id = $1 and c.status in ('waiting', 'blocked') order by c.created_at, c.id limit 100`, [accountId]);
  return Promise.all(rows.map((row) => withProblem(db, row)));
}
/** Tool actions in the review queue whose call was never prepared, because the worker stopped or the email could not be read. */
export async function listUnpreparedCalls(db: Queryable, accountId: string): Promise<{ actionId: string; decisionId: string; from: string; subject: string; ruleName: string | null; at: Date }[]> {
  return db.query(
    `select a.id as "actionId", d.id as "decisionId", d.from_email as "from", d.subject, a.rule_name as "ruleName", d.created_at as at from actions_log a join decisions d on d.id = a.decision_id
     where d.mail_account_id = $1 and a.type = 'call_tool' and a.status = 'awaiting_approval' and not exists (select 1 from tool_calls c where c.action_id = a.id) order by d.created_at limit 100`,
    [accountId],
  );
}
export async function requestPrepare(db: Queryable, accountId: string, actionId: string): Promise<boolean> {
  const [action] = await db.query("select a.decision_id from actions_log a join decisions d on d.id = a.decision_id where a.id = $1 and d.mail_account_id = $2 and a.type = 'call_tool' and a.status = 'awaiting_approval'", [actionId, accountId]);
  if (!action) return false;
  await enqueue(db, { type: TOOL_JOBS.prepare, key: `${TOOL_JOBS.prepare}:${action.decision_id}:${randomUUID()}`, payload: { accountId, decisionId: action.decision_id }, maxAttempts: 2 });
  return true;
}

export type NewCall = {
  accountId: string; connection: { id: string; name: string; url: string; sample?: boolean }; tool: { id: string; name: string; fingerprint: string }; argumentsText: string;
  actionId?: string; stepId?: string; aiFields?: string[]; problem?: string; usage?: { model: string; tokensIn: number; tokensOut: number };
};
/** Write a call down. One per action: a second preparation finds the first. */
export async function insertCall(db: Queryable, call: NewCall): Promise<string | null> {
  const digest = callDigest({ connectionId: call.connection.id, url: call.connection.url, toolName: call.tool.name, toolFingerprint: call.tool.fingerprint, argumentsText: call.argumentsText });
  const [row] = await db.query<{ id: string }>(
    `insert into tool_calls (id, mail_account_id, connection_id, tool_id, step_id, action_id, connection_name, url, tool_name, tool_fingerprint, arguments_text, digest, ai_fields, status, problem, model, tokens_in, tokens_out, sample)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) on conflict (action_id) do nothing returning id`,
    [`tcl_${randomUUID()}`, call.accountId, call.connection.id, call.tool.id, call.stepId ?? null, call.actionId ?? null, call.connection.name, call.connection.url, call.tool.name, call.tool.fingerprint, call.argumentsText, digest,
      call.aiFields ?? [], call.problem ? "blocked" : "waiting", call.problem ?? null, call.usage?.model ?? null, call.usage?.tokensIn ?? 0, call.usage?.tokensOut ?? 0, call.connection.sample ?? false],
  );
  return row?.id ?? null;
}

/** Try a tool by hand: write down what would be sent, for the person to read and approve on the next screen. */
export async function prepareTry(db: Db, accountId: string, toolId: string, values: Record<string, string>): Promise<ToolResult<{ id: string }> & { problems?: string[] }> {
  const found = await getDefinition(db, accountId, toolId);
  if (!found) return { ok: false, error: "That tool was not found." };
  if (found.tool.state !== "allowed") return { ok: false, error: "Allow the tool first." };
  const built = buildArguments(found.tool.inputSchema, values);
  if (!built.ok) return { ok: false, error: built.problems.join(" "), problems: built.problems };
  const [waiting] = await db.query<{ n: number }>("select count(*)::int as n from tool_calls where mail_account_id = $1 and action_id is null and status = 'waiting'", [accountId]);
  if ((waiting?.n ?? 0) >= MAX_WAITING_TRIES) return { ok: false, error: "Several tries are still waiting for your answer. Send or drop those first." };
  const id = await insertCall(db, { accountId, connection: found.connection, tool: found.tool, argumentsText: built.text });
  return id ? { ok: true, id } : { ok: false, error: "The call could not be written down." };
}

class Undo extends Error {}

/**
 * Approve or reject one call. Approving names the digest of what was on the
 * screen; when anything has changed since, nothing happens. A call of a rule
 * is decided together with its action, through the same command as the review
 * queue and in the same transaction.
 */
export async function decideToolCall(db: Db, accountId: string, id: string, input: { decision: "approve" | "reject"; digest: string; by: string }): Promise<ToolResult<{ runAt?: string; /** One more person has to approve; nothing is sent yet. */ needsSecond?: string }>> {
  // A call reaches the outside world, so approving one takes the right to send. Checked here as well as at the door.
  const refused = actorProblem(accountId, input.decision === "approve" ? "send" : "approve");
  if (refused) return { ok: false, error: refused };
  try {
    return await db.tx(async (tx) => {
      const [call] = await tx.query("select * from tool_calls where id = $1 and mail_account_id = $2 for update", [id, accountId]);
      if (!call) return { ok: false as const, error: "That call was not found." };
      const approve = input.decision === "approve";
      if (approve ? call.status !== "waiting" : !["waiting", "blocked"].includes(call.status)) return { ok: false as const, error: call.status === "blocked" ? "This call cannot be sent." : "This was already decided." };
      if (approve) {
        if (call.sample) return { ok: false as const, error: "This is sample data. There is no server behind it." };
        if (input.digest !== call.digest) return { ok: false as const, error: "What you were looking at is not what would be sent. Open the page again." };
        const problem = await whyNot(tx, call);
        if (problem) return { ok: false as const, error: problem };
        await tx.query("update tool_calls set status = 'approved', approved_digest = $2, approved_by = $3, approved_at = now() where id = $1", [id, input.digest, input.by]);
      }
      if (!call.action_id) {
        if (approve) await enqueue(tx, { type: TOOL_JOBS.call, key: `${TOOL_JOBS.call}:${id}`, payload: { accountId, callId: id, userId: currentActor()?.userId ?? null }, maxAttempts: 2 });
        else await tx.query("update tool_calls set status = 'rejected', finished_at = now() where id = $1", [id]);
        return { ok: true as const };
      }
      const nested: Db = { query: tx.query, tx: (fn) => fn(tx), close: async () => {} };
      const [result] = await bulkDecide(nested, accountId, [{ id: call.action_id, decision: input.decision }]);
      if (approve && result?.outcome === "needs_second") {
        // Their approval is recorded; the call itself goes back to waiting, for the next person to read the same text.
        await tx.query("update tool_calls set status = 'waiting', approved_digest = null, approved_by = null, approved_at = null where id = $1", [id]);
        return { ok: true as const, needsSecond: result.message ?? "One more person has to approve before it runs." };
      }
      if (result?.outcome !== (approve ? "approved" : "rejected")) throw new Undo(result?.message ?? "This is no longer waiting for approval.");
      return { ok: true as const, ...(result.runAt ? { runAt: result.runAt } : {}) };
    });
  } catch (error) {
    if (error instanceof Undo) return { ok: false, error: error.message };
    throw error;
  }
}

// ---- shared by approving and sending -------------------------------------------

export type CallRow = {
  id: string; mail_account_id: string; connection_id: string | null; tool_id: string | null; action_id: string | null; url: string; tool_name: string; tool_fingerprint: string;
  arguments_text: string; digest: string; approved_digest: string | null; status: CallStatus; attempts: number; sample: boolean;
};

/** Why a call may not go out as things stand, or null. Asked when it is approved and again just before it is sent. */
export async function whyNot(db: Queryable, call: CallRow): Promise<string | null> {
  if (!call.connection_id || !call.tool_id) return "The connection or the tool has been removed.";
  const [now] = await db.query(
    `select c.status, c.url, c.protocol, t.name, t.fingerprint, t.allowed_fingerprint, t.gone_at from tool_connections c join tool_definitions t on t.connection_id = c.id where c.id = $1 and t.id = $2 and c.mail_account_id = $3`,
    [call.connection_id, call.tool_id, call.mail_account_id],
  );
  if (!now) return "The connection or the tool has been removed.";
  if (now.status === "paused") return "The connection is paused.";
  if (!now.protocol) return "The server has not been checked yet.";
  if (now.url !== call.url || now.name !== call.tool_name) return "The connection has changed since this call was prepared.";
  if (now.gone_at) return "The server no longer has this tool.";
  if (!now.allowed_fingerprint) return "You no longer allow this tool.";
  if (now.allowed_fingerprint !== now.fingerprint || now.fingerprint !== call.tool_fingerprint) return "The server has changed what it says about this tool. Look at the tool and allow it again; this call has to be made anew.";
  const [today] = await db.query<{ n: number }>("select count(*)::int as n from tool_calls where mail_account_id = $1 and id <> $2 and approved_at > now() - interval '1 day' and status <> 'rejected'", [call.mail_account_id, call.id]);
  return (today?.n ?? 0) >= CALLS_PER_DAY ? `${CALLS_PER_DAY} calls were made in the last day, which is the limit.` : null;
}

/** Problems waiting on the connected-tools screens, for the sidebar. */
export async function countToolProblems(db: Queryable, accountId: string): Promise<number> {
  const [row] = await db.query<{ n: number }>(
    `select (select count(*) from tool_connections where mail_account_id = $1 and status = 'failed')::int + (select count(*) from webhooks where mail_account_id = $1 and status = 'paused' and paused_by = 'failures')::int
       + (select count(*) from tool_definitions where mail_account_id = $1 and gone_at is null and allowed_fingerprint is not null and allowed_fingerprint <> fingerprint)::int as n`,
    [accountId],
  );
  return row?.n ?? 0;
}
