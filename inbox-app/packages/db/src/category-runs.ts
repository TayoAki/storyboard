import { randomUUID } from "node:crypto";
import { assignByAi, assignByUser } from "./category-assign";
import { CategoryError, ensureCategories, lockCategories } from "./categories";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";
import { getAccountSettings, tokensUsedToday } from "./settings";

/** Batches of senders sorted by the AI, and the suggestions it was not sure enough about. The worker does the work. */

export const CATEGORY_RUN_JOB = "categories-run";
export const CATEGORY_NEW_JOB = "categories-new-senders";
/** Most senders one run looks at, busiest first. Run it again for the rest. */
export const MAX_RUN_SENDERS = 500;
/** Senders in one question to the model. */
export const RUN_BATCH = 10;
/** Below this the AI's guess is not even worth showing. */
export const MIN_SUGGESTION_CONFIDENCE = 0.4;

export type RunStatus = "queued" | "running" | "done" | "cancelled" | "budget" | "failed";
export type RunItemStatus = "pending" | "assigned" | "suggested" | "none" | "kept" | "failed";
export type CategoryRun = {
  id: string; scope: "uncategorised" | "selected" | "new"; status: RunStatus; total: number; error: string | null;
  model: string | null; tokensIn: number; tokensOut: number; createdAt: Date; finishedAt: Date | null;
  counts: Record<RunItemStatus, number>;
};
export type CategoryRunItem = { senderId: string; email: string; name: string | null; status: RunItemStatus; categoryName: string | null; confidence: number | null; reason: string | null };

/**
 * Queue a run. "uncategorised": every sender without a category who has not
 * already been looked at with the current list, busiest first. "selected": these senders, leaving
 * out the ones the user or a rule has settled. "new" is the automatic kind.
 */
export async function createCategoryRun(db: Db, accountId: string, input: { scope: "uncategorised" | "new" } | { scope: "selected"; senderIds: string[] }): Promise<{ id: string; total: number }> {
  await ensureCategories(db, accountId);
  return db.tx(async (tx) => {
    await lockCategories(tx, accountId);
    if ((await tx.query("select 1 from sender_categories where mail_account_id = $1 limit 1", [accountId])).length === 0) throw new CategoryError("Add at least one category first.", 409);
    if ((await tx.query("select 1 from category_runs where mail_account_id = $1 and status in ('queued', 'running')", [accountId])).length > 0) {
      throw new CategoryError("Senders are already being sorted. Wait for that to finish, or cancel it.", 409);
    }
    const id = `crun_${randomUUID()}`;
    await tx.query("insert into category_runs (id, mail_account_id, scope) values ($1, $2, $3)", [id, accountId, input.scope]);
    const free = "s.mail_account_id = $2 and not exists (select 1 from sender_category_assignments a where a.sender_id = s.id";
    // Already looked at with today's list of categories, without a clear answer. A new category makes them worth another look.
    const unseen = `not exists (select 1 from category_run_items i join category_runs r on r.id = i.run_id where i.sender_id = s.id and i.status in ('none', 'suggested')
      and r.created_at >= (select max(created_at) from sender_categories where mail_account_id = $2))`;
    const where =
      input.scope === "selected" ? `${free} and a.source <> 'ai') and s.id = any($3)`
      : input.scope === "new" ? `${free}) and ${unseen} and s.created_at >= (select auto_new_since from sender_category_settings where mail_account_id = $2 and auto_new)`
      : `${free}) and ${unseen}`;
    const items = await tx.query(
      `insert into category_run_items (run_id, sender_id, position)
       select $1, s.id, row_number() over (order by s.message_count desc, s.last_seen_at desc, s.id) from senders s where ${where}
       order by s.message_count desc, s.last_seen_at desc, s.id limit ${MAX_RUN_SENDERS} returning sender_id`,
      input.scope === "selected" ? [id, accountId, input.senderIds] : [id, accountId],
    );
    if (items.length === 0) {
      throw new CategoryError(input.scope === "selected" ? "You or your rules have already sorted these senders." : "There are no new senders to sort.", 409);
    }
    await tx.query("update category_runs set total = $2 where id = $1", [id, items.length]);
    await enqueue(tx, { type: CATEGORY_RUN_JOB, key: `${CATEGORY_RUN_JOB}:${id}`, payload: { accountId, runId: id } });
    return { id, total: items.length };
  });
}

const RUN_SELECT = `select r.*, c.* from category_runs r left join lateral (
    select count(*) filter (where status = 'pending')::int as pending, count(*) filter (where status = 'assigned')::int as assigned,
           count(*) filter (where status = 'suggested')::int as suggested, count(*) filter (where status = 'none')::int as none,
           count(*) filter (where status = 'kept')::int as kept, count(*) filter (where status = 'failed')::int as failed
    from category_run_items where run_id = r.id) c on true`;

const toRun = (row: any): CategoryRun => ({
  id: row.id, scope: row.scope, status: row.status, total: row.total, error: row.error, model: row.model, tokensIn: row.tokens_in, tokensOut: row.tokens_out,
  createdAt: row.created_at, finishedAt: row.finished_at,
  counts: { pending: row.pending, assigned: row.assigned, suggested: row.suggested, none: row.none, kept: row.kept, failed: row.failed },
});

export async function getCategoryRun(db: Queryable, accountId: string, id: string): Promise<{ run: CategoryRun; items: CategoryRunItem[] } | null> {
  const [row] = await db.query(`${RUN_SELECT} where r.id = $1 and r.mail_account_id = $2`, [id, accountId]);
  if (!row) return null;
  const items = await db.query(
    `select i.*, s.email, s.name from category_run_items i join senders s on s.id = i.sender_id where i.run_id = $1 order by i.position`,
    [id],
  );
  return {
    run: toRun(row),
    items: items.map((i) => ({ senderId: i.sender_id, email: i.email, name: i.name, status: i.status, categoryName: i.category_name, confidence: i.confidence, reason: i.reason })),
  };
}

export async function listCategoryRuns(db: Queryable, accountId: string, limit = 5): Promise<CategoryRun[]> {
  return (await db.query(`${RUN_SELECT} where r.mail_account_id = $1 order by r.created_at desc limit $2`, [accountId, limit])).map(toRun);
}

/** Stop a run. What it already sorted stays; a question already on its way to the model is thrown away. */
export async function cancelCategoryRun(db: Queryable, accountId: string, id: string): Promise<boolean> {
  return (await db.query("update category_runs set status = 'cancelled', finished_at = now() where id = $1 and mail_account_id = $2 and status in ('queued', 'running') returning id", [id, accountId])).length > 0;
}

/** True once today's tokens (emails handled plus senders sorted) reach the account's daily budget. */
export async function categoryBudgetReached(db: Queryable, accountId: string): Promise<boolean> {
  const { dailyTokenBudget, timezone } = await getAccountSettings(db, accountId);
  if (dailyTokenBudget === null) return false;
  const [row] = await db.query<{ tokens: number }>(
    `select coalesce(sum(tokens_in + tokens_out), 0)::int as tokens from category_runs
     where mail_account_id = $1 and created_at >= date_trunc('day', now() at time zone $2) at time zone $2`,
    [accountId, timezone],
  );
  return (await tokensUsedToday(db, accountId, timezone)) + (row?.tokens ?? 0) >= dailyTokenBudget;
}

export type RunSender = { senderId: string; email: string; name: string | null; subjects: string[] };

/** The next senders of a run, each with a few recent subjects. Nothing else about their mail is read. */
export async function nextRunSenders(db: Queryable, accountId: string, runId: string): Promise<RunSender[]> {
  const rows = await db.query(
    `select s.id, s.email, s.name, coalesce((
       select array_agg(x.subject) from (
         select d.subject from decisions d where d.mail_account_id = $1 and lower(d.from_email) = s.email order by d.created_at desc limit 5) x), '{}') as subjects
     from category_run_items i join senders s on s.id = i.sender_id
     where i.run_id = $2 and i.status = 'pending' order by i.position limit ${RUN_BATCH}`,
    [accountId, runId],
  );
  return rows.map((row) => ({ senderId: row.id, email: row.email, name: row.name, subjects: row.subjects }));
}

export type SenderVerdict = { senderId: string; categoryId: string | null; categoryName: string | null; confidence: number; reason: string; failed?: boolean };

/**
 * Store the answers for one batch and the tokens they cost, in one
 * transaction. Confident answers are assigned, weaker ones become
 * suggestions. Returns false, having stored only the cost, when the run was
 * cancelled while the model was thinking.
 */
export async function applyRunBatch(
  db: Db, input: { accountId: string; runId: string; threshold: number; verdicts: SenderVerdict[]; usage?: { model: string; tokensIn: number; tokensOut: number } },
): Promise<boolean> {
  const { accountId, runId, usage } = input;
  return db.tx(async (tx) => {
    await lockCategories(tx, accountId);
    const [run] = await tx.query<{ status: string }>("select status from category_runs where id = $1 for update", [runId]);
    if (!run) return false;
    if (usage) await tx.query("update category_runs set model = $2, tokens_in = tokens_in + $3, tokens_out = tokens_out + $4 where id = $1", [runId, usage.model, usage.tokensIn, usage.tokensOut]);
    if (run.status !== "running") return false;
    for (const verdict of input.verdicts) {
      const status = await applyVerdict(tx, input, verdict);
      const named = status === "assigned" || status === "suggested";
      await tx.query("update category_run_items set status = $3, category_name = $4, confidence = $5, reason = $6 where run_id = $1 and sender_id = $2 and status = 'pending'", [
        runId, verdict.senderId, status, named ? verdict.categoryName : null, verdict.failed ? null : verdict.confidence, verdict.reason,
      ]);
    }
    return true;
  });
}

async function applyVerdict(tx: Queryable, { accountId, runId, threshold }: { accountId: string; runId: string; threshold: number }, verdict: SenderVerdict): Promise<RunItemStatus> {
  if (verdict.failed) return "failed";
  const { senderId, categoryId, confidence, reason } = verdict;
  if (!categoryId || confidence < MIN_SUGGESTION_CONFIDENCE) return "none";
  // The user already said no to exactly this.
  if ((await tx.query("select 1 from sender_category_suggestions where sender_id = $1 and category_id = $2 and status = 'dismissed'", [senderId, categoryId])).length > 0) return "none";
  if (confidence >= threshold) {
    const done = await assignByAi(tx, { accountId, senderId, categoryId, confidence, reason, runId });
    return done === "gone" ? "failed" : done;
  }
  const [current] = await tx.query<{ source: string; category_id: string | null }>("select source, category_id from sender_category_assignments where sender_id = $1", [senderId]);
  if (current && (current.source !== "ai" || current.category_id === categoryId)) return "kept";
  if ((await tx.query("select 1 from sender_categories where id = $1", [categoryId])).length === 0) return "failed";
  await tx.query("update sender_category_suggestions set status = 'outdated', decided_at = now() where sender_id = $1 and status = 'open'", [senderId]);
  await tx.query("insert into sender_category_suggestions (id, mail_account_id, sender_id, category_id, confidence, reason, run_id) values ($1,$2,$3,$4,$5,$6,$7)", [`csug_${randomUUID()}`, accountId, senderId, categoryId, confidence, reason, runId]);
  return "suggested";
}

/** End a run that is still going. A run the user cancelled stays cancelled. */
export async function finishCategoryRun(db: Queryable, runId: string, status: "done" | "budget" | "failed", error: string | null = null): Promise<void> {
  await db.query("update category_runs set status = $2, error = $3, finished_at = now() where id = $1 and status in ('queued', 'running')", [runId, status, error?.slice(0, 500) ?? null]);
}

/** When automatic sorting is on, ask for a look at new senders shortly. Everyone who writes within the same few minutes shares one job. */
export async function queueNewSenders(db: Queryable, accountId: string, delayMinutes = 2, now = Date.now()): Promise<boolean> {
  const on = await db.query("select 1 from sender_category_settings where mail_account_id = $1 and auto_new", [accountId]);
  if (on.length === 0) return false;
  const slot = Math.floor(now / (delayMinutes * 60_000)) + 1;
  return enqueue(db, { type: CATEGORY_NEW_JOB, key: `${CATEGORY_NEW_JOB}:${accountId}:${slot}`, payload: { accountId }, runAt: new Date(slot * delayMinutes * 60_000) });
}

export type CategorySuggestion = { id: string; senderId: string; email: string; name: string | null; categoryId: string; categoryName: string; color: string; confidence: number; reason: string | null; emails: number; createdAt: Date };

export async function listCategorySuggestions(db: Queryable, accountId: string): Promise<CategorySuggestion[]> {
  const rows = await db.query(
    `select g.*, s.email, s.name, s.message_count, c.name as category_name, c.color from sender_category_suggestions g
     join senders s on s.id = g.sender_id join sender_categories c on c.id = g.category_id
     where g.mail_account_id = $1 and g.status = 'open' order by g.confidence desc, s.message_count desc, s.email limit 500`,
    [accountId],
  );
  return rows.map((row) => ({
    id: row.id, senderId: row.sender_id, email: row.email, name: row.name, categoryId: row.category_id, categoryName: row.category_name, color: row.color,
    confidence: row.confidence, reason: row.reason, emails: row.message_count, createdAt: row.created_at,
  }));
}

/** Accepting makes it the user's own choice. Dismissing means the AI will not propose the same category for that sender again. */
export async function decideSuggestions(db: Db, accountId: string, ids: string[], accept: boolean): Promise<number> {
  if (!accept) {
    return (await db.query("update sender_category_suggestions set status = 'dismissed', decided_at = now() where mail_account_id = $1 and id = any($2) and status = 'open' returning id", [accountId, ids])).length;
  }
  const open = await db.query<{ sender_id: string; category_id: string }>("select sender_id, category_id from sender_category_suggestions where mail_account_id = $1 and id = any($2) and status = 'open'", [accountId, ids]);
  const byCategory = new Map<string, string[]>();
  for (const row of open) byCategory.set(row.category_id, [...(byCategory.get(row.category_id) ?? []), row.sender_id]);
  let changed = 0;
  for (const [categoryId, senders] of byCategory) changed += (await assignByUser(db, accountId, senders, categoryId)).changed;
  return changed;
}
