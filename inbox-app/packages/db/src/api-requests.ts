import type { FilledField } from "@app/core";
import { requestUndo } from "./commands";
import type { Db, Queryable } from "./db";

/**
 * What the developer API keeps about requests: idempotency records for
 * writes, a log of what each key asked for (no bodies), and which key made a
 * change to the review queue.
 */

/** How long an Idempotency-Key is remembered. After this the same key is a new request. */
export const IDEMPOTENCY_RETENTION_HOURS = 24;
/** A first request that never finished (the server stopped) blocks retries for this long, then the retry runs. */
export const IDEMPOTENCY_STALE_SECONDS = 60;
/** How long the request log is kept. */
export const API_LOG_RETENTION_DAYS = 30;

export type IdempotencyStart =
  | { state: "started" }
  | { state: "replay"; status: number; response: unknown }
  | { state: "mismatch" }
  | { state: "in_progress" };

/**
 * Claim an Idempotency-Key for a request. "started": this is the first
 * request, run it and call finishIdempotent. "replay": it already ran, answer
 * with the stored response. "mismatch": the key was used for a different
 * request. "in_progress": the first request is still running.
 */
export async function beginIdempotent(db: Queryable, input: { keyId: string; idemKey: string; requestHash: string }): Promise<IdempotencyStart> {
  await db.query(
    `delete from api_idempotency where key_id = $1 and idem_key = $2
       and (created_at < now() - interval '${IDEMPOTENCY_RETENTION_HOURS} hours' or (status is null and created_at < now() - interval '${IDEMPOTENCY_STALE_SECONDS} seconds'))`,
    [input.keyId, input.idemKey],
  );
  const inserted = await db.query(
    "insert into api_idempotency (key_id, idem_key, request_hash) values ($1, $2, $3) on conflict (key_id, idem_key) do nothing returning idem_key",
    [input.keyId, input.idemKey, input.requestHash],
  );
  if (inserted.length > 0) return { state: "started" };
  const [row] = await db.query<{ request_hash: string; status: number | null; response: unknown }>(
    "select request_hash, status, response from api_idempotency where key_id = $1 and idem_key = $2",
    [input.keyId, input.idemKey],
  );
  if (!row) return { state: "in_progress" }; // removed between the two statements: the caller retries
  if (row.request_hash !== input.requestHash) return { state: "mismatch" };
  if (row.status == null) return { state: "in_progress" };
  return { state: "replay", status: row.status, response: row.response };
}

/** Keep the response of a finished write, to replay for a retry with the same key. */
export async function finishIdempotent(db: Queryable, input: { keyId: string; idemKey: string; status: number; response: unknown }): Promise<void> {
  await db.query("update api_idempotency set status = $3, response = $4 where key_id = $1 and idem_key = $2", [input.keyId, input.idemKey, input.status, JSON.stringify(input.response)]);
}

/** Forget a key whose request failed on the server's side, so a retry runs again. */
export async function abandonIdempotent(db: Queryable, input: { keyId: string; idemKey: string }): Promise<void> {
  await db.query("delete from api_idempotency where key_id = $1 and idem_key = $2 and status is null", [input.keyId, input.idemKey]);
}

export type ApiRequestRecord = {
  keyId: string; accountId: string; requestId: string; method: string; path: string; status: number; durationMs: number;
  /** What a write changed, for example "rule:rule_123". */
  resource?: string | null;
  errorCode?: string | null;
};

export async function logApiRequest(db: Queryable, record: ApiRequestRecord): Promise<void> {
  await db.query(
    `insert into api_request_log (key_id, mail_account_id, request_id, method, path, status, duration_ms, resource, error_code)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [record.keyId, record.accountId, record.requestId, record.method, record.path.slice(0, 300), record.status, Math.round(record.durationMs), record.resource ?? null, record.errorCode ?? null],
  );
}

export type ApiRequestRow = {
  id: string; requestId: string; method: string; path: string; status: number; durationMs: number; resource: string | null; errorCode: string | null; createdAt: Date;
};

/** A key's most recent requests, newest first. Empty for a key of another account. */
export async function listApiRequests(db: Queryable, accountId: string, keyId: string, limit = 100): Promise<ApiRequestRow[]> {
  const rows = await db.query(
    `select id, request_id, method, path, status, duration_ms, resource, error_code, created_at from api_request_log
     where key_id = $1 and mail_account_id = $2 order by id desc limit $3`,
    [keyId, accountId, Math.min(Math.max(limit, 1), 500)],
  );
  return rows.map((row) => ({
    id: String(row.id), requestId: row.request_id, method: row.method, path: row.path, status: row.status, durationMs: row.duration_ms,
    resource: row.resource, errorCode: row.error_code, createdAt: row.created_at,
  }));
}

/** Remove rate-limit minutes, idempotency records and log lines that are past their retention. Cheap; called now and then. */
export async function pruneApiRecords(db: Queryable): Promise<void> {
  await db.query("delete from api_rate_windows where window_start < now() - interval '10 minutes'");
  await db.query(`delete from api_idempotency where created_at < now() - interval '${IDEMPOTENCY_RETENTION_HOURS} hours'`);
  await db.query(`delete from api_request_log where created_at < now() - interval '${API_LOG_RETENTION_DAYS} days'`);
}

export type ReviewPageItem = {
  id: string; decision_id: string; position: number; type: string; tier: number; params: Record<string, string>; policy_reason: string;
  subject: string; from_email: string; rule_id: string | null; rule_name: string | null; source: string | null; confidence: number | null; reason: string;
  created_at: string; created_text: string; origin: string | null; filled: FilledField[] | null;
};

/**
 * One page of the review queue: actions waiting for approval, newest email
 * first, in the order of listReviewItems. `after` is the place of the last
 * item already read (its email's exact timestamp and id, and its position),
 * so items that arrive later never shift a page.
 */
export async function listReviewPage(
  db: Queryable,
  accountId: string,
  page: { after?: { at: string; decisionId: string; position: number } | null; limit: number },
): Promise<ReviewPageItem[]> {
  const params: unknown[] = [accountId];
  let where = "d.mail_account_id = $1 and a.status = 'awaiting_approval'";
  if (page.after) {
    params.push(page.after.at, page.after.decisionId, page.after.position);
    where += " and ((d.created_at, d.id) < ($2::timestamptz, $3) or (d.created_at = $2::timestamptz and d.id = $3 and a.position > $4))";
  }
  params.push(page.limit);
  const rows = await db.query(
    `select a.id, a.decision_id, a.position, a.type, a.tier, a.params, a.policy_reason, a.filled, m.origin,
            d.subject, d.from_email, coalesce(a.rule_id, d.rule_id) as rule_id, coalesce(a.rule_name, d.rule_name) as rule_name,
            coalesce(m.source, d.source) as source, coalesce(m.confidence, d.confidence) as confidence, coalesce(m.reason, d.reason) as reason, d.created_at, d.created_at::text as created_text
     from actions_log a join decisions d on d.id = a.decision_id
       left join lateral (select source, confidence, reason, origin from decision_matches m where m.decision_id = d.id and m.rule_name = a.rule_name order by m.position limit 1) m on true
     where ${where} order by d.created_at desc, d.id desc, a.position limit $${params.length}`,
    params,
  );
  return rows.map((row) => ({ ...row, confidence: row.confidence == null ? null : Number(row.confidence), created_at: new Date(row.created_at).toISOString() }));
}

const actorFor = (keyName: string) => `API key “${keyName}”`;

/**
 * Mark the approval or rejection that bulkDecide just recorded as made
 * through the API: the event gets the key's id, and the timeline names the
 * key instead of the account owner. An action is decided once, so there is
 * exactly one such event to mark.
 */
export async function attributeDecisionToApiKey(db: Queryable, input: { accountId: string; actionId: string; kind: "approved" | "rejected"; keyId: string; keyName: string }): Promise<void> {
  await db.query(
    `update action_events set api_key_id = $4, actor = $5, detail = detail || $6::jsonb
     where mail_account_id = $1 and action_id = $2 and kind = $3 and api_key_id is null`,
    [input.accountId, input.actionId, input.kind, input.keyId, actorFor(input.keyName), JSON.stringify({ via: "api", apiKeyId: input.keyId })],
  );
}

export type ApiUndoResult = "requested" | "not_found" | "not_undoable";

/**
 * Ask for one action to be undone on behalf of an API key, under the web
 * app's rule (applied, reversible, not undone yet), and record which key
 * asked. Asking twice queues one undo and records one event.
 */
export async function requestUndoViaApi(db: Db, input: { accountId: string; actionId: string; keyId: string; keyName: string }): Promise<ApiUndoResult> {
  const [action] = await db.query<{ decision_id: string }>(
    "select a.decision_id from actions_log a join decisions d on d.id = a.decision_id where a.id = $1 and d.mail_account_id = $2",
    [input.actionId, input.accountId],
  );
  if (!action) return "not_found";
  const [before] = await db.query("select 1 from jobs where key = $1", [`undo:${input.actionId}`]);
  if (!(await requestUndo(db, input.actionId))) return "not_undoable";
  if (!before) {
    await db.query(
      "insert into action_events (mail_account_id, decision_id, action_id, kind, actor, detail, api_key_id) values ($1, $2, $3, 'undo_requested', $4, $5, $6)",
      [input.accountId, action.decision_id, input.actionId, actorFor(input.keyName), JSON.stringify({ via: "api", apiKeyId: input.keyId }), input.keyId],
    );
  }
  return "requested";
}

/** Turn a rule on or off. False when it is not the account's. */
export async function setRuleEnabled(db: Queryable, accountId: string, id: string, enabled: boolean): Promise<boolean> {
  return (await db.query("update rules set enabled = $3 where id = $1 and mail_account_id = $2 returning id", [id, accountId, enabled])).length > 0;
}

/** Delete a rule. False when it is not the account's. */
export async function deleteRule(db: Queryable, accountId: string, id: string): Promise<boolean> {
  return (await db.query("delete from rules where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length > 0;
}
