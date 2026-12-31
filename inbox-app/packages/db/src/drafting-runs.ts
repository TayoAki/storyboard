import { randomUUID } from "node:crypto";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";
import { getAccountSettings, tokensUsedToday } from "./settings";

/**
 * Bookkeeping for drafting: what was supplied to each drafted reply, the
 * "try a draft" runs, and "learn my style" runs. None of it keeps an email.
 */

export type SuppliedItem = { kind: "reply" | "fact"; id: string; title: string; matched: string[]; onlyIfAsked?: boolean };
export type Supplied = { profile: boolean; replies: SuppliedItem[]; facts: SuppliedItem[] };
type TokenUse = { model: string; tokensIn: number; tokensOut: number };

// ---- what a real draft was given --------------------------------------------

/**
 * Record what was supplied to the reply drafted for one decision. Recording
 * the same decision again replaces the earlier record (a reprocessed email).
 */
export async function recordDraftContext(db: Db, input: { accountId: string; decisionId: string; supplied: Supplied }): Promise<void> {
  await db.tx(async (tx) => {
    await tx.query("delete from draft_context_uses where decision_id = $1", [input.decisionId]);
    const id = `dcu_${randomUUID()}`;
    await tx.query("insert into draft_context_uses (id, mail_account_id, decision_id, profile_used) values ($1,$2,$3,$4)", [id, input.accountId, input.decisionId, input.supplied.profile]);
    for (const [position, item] of [...input.supplied.replies, ...input.supplied.facts].entries()) {
      await tx.query("insert into draft_context_items (use_id, kind, item_id, title, matched, position) values ($1,$2,$3,$4,$5,$6) on conflict do nothing", [
        id, item.kind, item.id, item.title, item.matched.slice(0, 6), position,
      ]);
    }
  });
}

export type DraftContextRecord = {
  id: string; decisionId: string; createdAt: Date; subject: string; fromEmail: string; ruleName: string | null;
  profileUsed: boolean; items: { kind: "reply" | "fact"; id: string; title: string; matched: string[]; stillExists: boolean }[];
};

const RECORD_SQL = `select u.id, u.decision_id, u.created_at, u.profile_used, d.subject, d.from_email, d.rule_name,
    coalesce((select json_agg(json_build_object('kind', i.kind, 'id', i.item_id, 'title', i.title, 'matched', i.matched,
        'stillExists', exists (select 1 from saved_replies r where r.id = i.item_id) or exists (select 1 from drafting_facts f where f.id = i.item_id)) order by i.position)
      from draft_context_items i where i.use_id = u.id), '[]'::json) as items
  from draft_context_uses u join decisions d on d.id = u.decision_id`;

const rowToRecord = (row: any): DraftContextRecord => ({
  id: row.id, decisionId: row.decision_id, createdAt: row.created_at, subject: row.subject, fromEmail: row.from_email, ruleName: row.rule_name,
  profileUsed: row.profile_used, items: row.items,
});

/** Drafts the app wrote, newest first, with what each was given. `itemId` narrows to drafts given one saved reply or fact. */
export async function listDraftContexts(db: Queryable, accountId: string, opts: { limit?: number; itemId?: string } = {}): Promise<DraftContextRecord[]> {
  const limit = Math.min(100, Math.max(1, opts.limit ?? 30));
  const rows = opts.itemId
    ? await db.query(`${RECORD_SQL} where u.mail_account_id = $1 and exists (select 1 from draft_context_items i where i.use_id = u.id and i.item_id = $3) order by u.created_at desc limit $2`, [accountId, limit, opts.itemId])
    : await db.query(`${RECORD_SQL} where u.mail_account_id = $1 order by u.created_at desc limit $2`, [accountId, limit]);
  return rows.map(rowToRecord);
}

export async function getDraftContextForDecision(db: Queryable, accountId: string, decisionId: string): Promise<DraftContextRecord | null> {
  const rows = await db.query(`${RECORD_SQL} where u.mail_account_id = $1 and u.decision_id = $2`, [accountId, decisionId]);
  return rows[0] ? rowToRecord(rows[0]) : null;
}

// ---- the daily AI budget ------------------------------------------------------

/**
 * Whether the account has used today's AI budget, counting this feature's own
 * calls as well: they have no decision, so the engine's total leaves them out.
 */
export async function draftingOverBudget(db: Queryable, accountId: string): Promise<boolean> {
  const { dailyTokenBudget, timezone } = await getAccountSettings(db, accountId);
  if (dailyTokenBudget === null) return false;
  const [own] = await db.query<{ tokens: number }>(
    `select coalesce(sum(tokens_in + tokens_out), 0)::int as tokens from (
       select mail_account_id, created_at, tokens_in, tokens_out from drafting_playground_runs
       union all select mail_account_id, created_at, tokens_in, tokens_out from style_learning_runs) runs
     where mail_account_id = $1 and created_at >= date_trunc('day', now() at time zone $2) at time zone $2`,
    [accountId, timezone],
  );
  return (await tokensUsedToday(db, accountId, timezone)) + (own?.tokens ?? 0) >= dailyTokenBudget;
}

// ---- try a draft -------------------------------------------------------------

export const PLAYGROUND_JOB = "drafting-playground";
export const PLAYGROUND_DAILY_LIMIT = 40;

export type PlaygroundEmail = { fromName: string | null; fromEmail: string; subject: string; body: string };
export type PlaygroundRun = {
  id: string; status: "working" | "ready" | "failed"; guidance: string | null;
  withProfile: string | null; withoutProfile: string | null; supplied: Supplied; contextChars: number;
  error: string | null; createdAt: Date; finishedAt: Date | null;
};

const rowToRun = (row: any): PlaygroundRun => ({
  id: row.id, status: row.status, guidance: row.guidance, withProfile: row.with_profile, withoutProfile: row.without_profile,
  supplied: row.supplied, contextChars: row.context_chars, error: row.error, createdAt: row.created_at, finishedAt: row.finished_at,
});

export async function playgroundRunsToday(db: Queryable, accountId: string): Promise<number> {
  return (await db.query<{ n: number }>("select count(*)::int as n from drafting_playground_runs where mail_account_id = $1 and created_at > now() - interval '1 day'", [accountId]))[0]!.n;
}

/** Queue a trial draft. The pasted email is kept only until the worker has finished. */
export async function requestPlaygroundRun(db: Db, input: { accountId: string; email: PlaygroundEmail; guidance?: string | null }): Promise<string> {
  const id = `try_${randomUUID()}`;
  await db.tx(async (tx) => {
    await tx.query("insert into drafting_playground_runs (id, mail_account_id, guidance, email) values ($1,$2,$3,$4)", [id, input.accountId, input.guidance?.trim() || null, JSON.stringify(input.email)]);
    await enqueue(tx, { type: PLAYGROUND_JOB, key: `${PLAYGROUND_JOB}:${id}`, payload: { accountId: input.accountId, runId: id }, maxAttempts: 1 });
  });
  return id;
}

export async function getPlaygroundRun(db: Queryable, accountId: string, id: string): Promise<PlaygroundRun | null> {
  const rows = await db.query("select * from drafting_playground_runs where id = $1 and mail_account_id = $2", [id, accountId]);
  return rows[0] ? rowToRun(rows[0]) : null;
}

/** For the worker: the run and its email, only while it is still waiting. */
export async function loadPendingPlaygroundRun(db: Queryable, id: string): Promise<{ accountId: string; guidance: string | null; email: PlaygroundEmail } | null> {
  const rows = await db.query("select mail_account_id, guidance, email from drafting_playground_runs where id = $1 and status = 'working' and email is not null", [id]);
  return rows[0] ? { accountId: rows[0].mail_account_id, guidance: rows[0].guidance, email: rows[0].email } : null;
}

/** Store the result and drop the pasted email. */
export async function finishPlaygroundRun(
  db: Queryable,
  id: string,
  result: { withProfile: string; withoutProfile: string; supplied: Supplied; contextChars: number; usage?: TokenUse } | { error: string },
): Promise<void> {
  if ("error" in result) {
    await db.query("update drafting_playground_runs set status = 'failed', error = $2, email = null, finished_at = now() where id = $1 and status = 'working'", [id, result.error]);
    return;
  }
  await db.query(
    `update drafting_playground_runs set status = 'ready', with_profile = $2, without_profile = $3, supplied = $4, context_chars = $5,
       model = $6, tokens_in = $7, tokens_out = $8, email = null, finished_at = now() where id = $1 and status = 'working'`,
    [id, result.withProfile, result.withoutProfile, JSON.stringify(result.supplied), result.contextChars, result.usage?.model ?? null, result.usage?.tokensIn ?? 0, result.usage?.tokensOut ?? 0],
  );
}

// ---- learn my style ----------------------------------------------------------

export const STYLE_JOB = "drafting-learn-style";
export const STYLE_DAILY_LIMIT = 5;

export type StyleRun = {
  id: string; status: "working" | "ready" | "failed" | "accepted" | "discarded"; description: string | null;
  emailsRead: number; charsSent: number; error: string | null; createdAt: Date; finishedAt: Date | null;
};

const rowToStyle = (row: any): StyleRun => ({
  id: row.id, status: row.status, description: row.description, emailsRead: row.emails_read, charsSent: row.chars_sent,
  error: row.error, createdAt: row.created_at, finishedAt: row.finished_at,
});

export async function styleRunsToday(db: Queryable, accountId: string): Promise<number> {
  return (await db.query<{ n: number }>("select count(*)::int as n from style_learning_runs where mail_account_id = $1 and created_at > now() - interval '1 day'", [accountId]))[0]!.n;
}

/** Queue a reading of the user's sent mail. Returns null while another one is still running. */
export async function requestStyleLearning(db: Db, accountId: string): Promise<string | null> {
  return db.tx(async (tx) => {
    const id = `style_${randomUUID()}`;
    // A partial unique index allows one working run per account.
    const rows = await tx.query("insert into style_learning_runs (id, mail_account_id) values ($1,$2) on conflict do nothing returning id", [id, accountId]);
    if (rows.length === 0) return null;
    await enqueue(tx, { type: STYLE_JOB, key: `${STYLE_JOB}:${id}`, payload: { accountId, runId: id }, maxAttempts: 1 });
    return id;
  });
}

export async function getStyleRun(db: Queryable, accountId: string, id: string): Promise<StyleRun | null> {
  const rows = await db.query("select * from style_learning_runs where id = $1 and mail_account_id = $2", [id, accountId]);
  return rows[0] ? rowToStyle(rows[0]) : null;
}

/** The latest run, unless the user has already decided on it. An older failure is never shown again after a newer run. */
export async function getOpenStyleRun(db: Queryable, accountId: string): Promise<StyleRun | null> {
  const rows = await db.query("select * from style_learning_runs where mail_account_id = $1 order by created_at desc, id limit 1", [accountId]);
  return rows[0] && ["working", "ready", "failed"].includes(rows[0].status) ? rowToStyle(rows[0]) : null;
}

export async function finishStyleRun(
  db: Queryable,
  id: string,
  result: { description: string; emailsRead: number; charsSent: number; usage?: TokenUse } | { error: string; emailsRead?: number },
): Promise<void> {
  if ("error" in result) {
    await db.query("update style_learning_runs set status = 'failed', error = $2, emails_read = $3, finished_at = now() where id = $1 and status = 'working'", [id, result.error, result.emailsRead ?? 0]);
    return;
  }
  await db.query(
    `update style_learning_runs set status = 'ready', description = $2, emails_read = $3, chars_sent = $4, model = $5, tokens_in = $6, tokens_out = $7, finished_at = now()
     where id = $1 and status = 'working'`,
    [id, result.description, result.emailsRead, result.charsSent, result.usage?.model ?? null, result.usage?.tokensIn ?? 0, result.usage?.tokensOut ?? 0],
  );
}

/**
 * The user's decision on a finished run. Accepting stores the description (as
 * the user edited it) in the profile; discarding removes it. Nothing is used
 * in a draft before the user accepts. Returns false when the run is not ready.
 */
export async function decideStyleRun(db: Db, accountId: string, id: string, decision: { outcome: "accepted"; description: string } | { outcome: "discarded" }): Promise<boolean> {
  return db.tx(async (tx) => {
    const allowed = decision.outcome === "accepted" ? "('ready')" : "('ready', 'failed')";
    const rows = await tx.query(`select id from style_learning_runs where id = $1 and mail_account_id = $2 and status in ${allowed} for update`, [id, accountId]);
    if (rows.length === 0) return false;
    if (decision.outcome === "accepted") {
      // The profile now holds the text; a second copy here would outlive "Remove".
      await tx.query("update style_learning_runs set status = 'accepted', description = null where id = $1", [id]);
      await tx.query(
        `insert into writing_profiles (mail_account_id, learned_style) values ($1, $2)
         on conflict (mail_account_id) do update set learned_style = excluded.learned_style, updated_at = now()`,
        [accountId, decision.description.trim()],
      );
    } else {
      await tx.query("update style_learning_runs set status = 'discarded', description = null, error = null where id = $1", [id]);
    }
    return true;
  });
}
