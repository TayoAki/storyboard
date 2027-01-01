import { randomUUID } from "node:crypto";
import { BROWSE_LIMITS, type BrowseAction, type PageElement } from "@app/core";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";

/**
 * The AI's web browser, as the rest of the app sees it: runs and their steps.
 * The web app starts, answers and stops a run here; the worker does the
 * browsing, one short job per step, so mail never waits behind it.
 */
export const BROWSE_JOB = "browse-step";
export const BROWSE_CLEANUP_JOB = "browse-cleanup";
/** Pictures of pages are thrown away this many days after they were taken. */
export const BROWSE_PICTURE_DAYS = 7;

export type BrowserRunStatus = "queued" | "preparing" | "working" | "needs_ok" | "done" | "failed" | "stopped";
export type BrowserStepStatus = "doing" | "waiting" | "allowed" | "done" | "failed" | "declined" | "refused";
export type BrowserStep = {
  id: string; n: number; action: BrowseAction; element: PageElement | null; label: string; question: string | null; status: BrowserStepStatus;
  note: string | null; url: string | null; title: string | null; picture: boolean; createdAt: Date;
};
export type BrowserRun = {
  id: string; accountId: string; userId: string; goal: string; status: BrowserRunStatus; host: "render" | "local" | null; session: string | null;
  typingHosts: string[]; part: number; found: boolean | null; answer: string | null; error: string | null; createdAt: Date; updatedAt: Date; finishedAt: Date | null;
};
export const BROWSE_ACTIVE: readonly BrowserRunStatus[] = ["queued", "preparing", "working", "needs_ok"];
const ACTIVE = "('queued', 'preparing', 'working', 'needs_ok')";

const toRun = (row: any): BrowserRun => ({
  id: row.id, accountId: row.mail_account_id, userId: row.user_id, goal: row.goal, status: row.status, host: row.host, session: row.session, typingHosts: row.typing_hosts,
  part: row.part, found: row.found, answer: row.answer, error: row.error, createdAt: row.created_at, updatedAt: row.updated_at, finishedAt: row.finished_at,
});
const toStep = (row: any): BrowserStep => ({
  id: row.id, n: row.n, action: row.action, element: row.element, label: row.label, question: row.question, status: row.status, note: row.note, url: row.url, title: row.title, picture: row.has_picture, createdAt: row.created_at,
});
const STEP = "id, n, action, element, label, question, status, note, url, title, picture is not null as has_picture, created_at";

/** Queue the next look at a run. The key holds a random part: every call is a new job, and the handler itself makes repeats harmless. */
export const queueBrowse = (db: Queryable, runId: string, delayMs = 0) =>
  enqueue(db, { type: BROWSE_JOB, key: `${BROWSE_JOB}:${runId}:${randomUUID()}`, payload: { runId }, maxAttempts: 1, ...(delayMs ? { runAt: new Date(Date.now() + delayMs) } : {}) });
const queueCleanup = (db: Queryable, runId: string) => enqueue(db, { type: BROWSE_CLEANUP_JOB, key: `${BROWSE_CLEANUP_JOB}:${runId}`, payload: { runId }, maxAttempts: 4 });

export type StartBrowse = { ok: true; id: string } | { ok: false; code: "busy" | "limit" | "invalid"; error: string };

export async function startBrowserRun(db: Db, accountId: string, userId: string, goal: string): Promise<StartBrowse> {
  const text = goal.trim();
  if (text.length < 3 || text.length > BROWSE_LIMITS.goal) return { ok: false, code: "invalid", error: "Say in a sentence or two what to look for." };
  return db.tx(async (tx) => {
    await tx.query("select id from mail_accounts where id = $1 for update", [accountId]);
    const [used] = await tx.query<{ n: number }>("select count(*)::int as n from browser_runs where mail_account_id = $1 and created_at > now() - interval '1 day'", [accountId]);
    if ((used?.n ?? 0) >= BROWSE_LIMITS.runsPerDay) return { ok: false, code: "limit", error: `The browser was used ${BROWSE_LIMITS.runsPerDay} times today, which is the limit. Try again tomorrow.` };
    // One that was left standing for so long has lost its browser anyway.
    const old = await tx.query<{ id: string }>(`update browser_runs set status = 'failed', error = 'Nobody answered, so this was ended.', finished_at = now() where mail_account_id = $1 and user_id = $2 and status in ${ACTIVE} and updated_at < now() - make_interval(mins => $3) returning id`, [accountId, userId, BROWSE_LIMITS.openMinutes]);
    for (const row of old) await queueCleanup(tx, row.id);
    const busy = await tx.query(`select id from browser_runs where mail_account_id = $1 and user_id = $2 and status in ${ACTIVE}`, [accountId, userId]);
    if (busy.length) return { ok: false, code: "busy", error: "Your browser is still busy with an earlier task. Stop that one first." };
    const id = `brun_${randomUUID()}`;
    await tx.query("insert into browser_runs (id, mail_account_id, user_id, goal) values ($1, $2, $3, $4)", [id, accountId, userId, text]);
    await queueBrowse(tx, id);
    return { ok: true, id };
  });
}

/** A run is its starter's own: others in a shared mailbox do not see it. */
export async function getBrowserRun(db: Queryable, accountId: string, userId: string, id: string): Promise<{ run: BrowserRun; steps: BrowserStep[] } | null> {
  const [row] = await db.query("select * from browser_runs where id = $1 and mail_account_id = $2 and user_id = $3", [id, accountId, userId]);
  return row ? { run: toRun(row), steps: await browserSteps(db, id) } : null;
}
export const browserSteps = async (db: Queryable, runId: string): Promise<BrowserStep[]> => (await db.query(`select ${STEP} from browser_steps where run_id = $1 order by n`, [runId])).map(toStep);
export async function listBrowserRuns(db: Queryable, accountId: string, userId: string, limit = 20): Promise<BrowserRun[]> {
  return (await db.query("select * from browser_runs where mail_account_id = $1 and user_id = $2 order by created_at desc limit $3", [accountId, userId, limit])).map(toRun);
}
export async function browserPicture(db: Queryable, accountId: string, userId: string, stepId: string): Promise<Buffer | null> {
  const [row] = await db.query<{ picture: Buffer | null }>("select s.picture from browser_steps s join browser_runs r on r.id = s.run_id where s.id = $1 and r.mail_account_id = $2 and r.user_id = $3", [stepId, accountId, userId]);
  return row?.picture ?? null;
}

/** Answer the question a run is waiting with. False when that step is not waiting (answered already, or the run was stopped). */
export async function decideBrowserStep(db: Db, accountId: string, userId: string, stepId: string, allow: boolean): Promise<boolean> {
  return db.tx(async (tx) => {
    const [row] = await tx.query<{ run_id: string }>(
      `update browser_steps s set status = $4, decided_by = $3, decided_at = now(), note = case when $4 = 'declined' then 'You said no.' end from browser_runs r
       where s.id = $1 and s.status = 'waiting' and r.id = s.run_id and r.mail_account_id = $2 and r.user_id = $3 and r.status = 'needs_ok' returning s.run_id`,
      [stepId, accountId, userId, allow ? "allowed" : "declined"],
    );
    if (!row) return false;
    await tx.query("update browser_runs set status = 'working', updated_at = now() where id = $1", [row.run_id]);
    await queueBrowse(tx, row.run_id);
    return true;
  });
}

export async function stopBrowserRun(db: Db, accountId: string, userId: string, id: string): Promise<boolean> {
  return db.tx(async (tx) => {
    const rows = await tx.query(`update browser_runs set status = 'stopped', updated_at = now(), finished_at = now() where id = $1 and mail_account_id = $2 and user_id = $3 and status in ${ACTIVE} returning id`, [id, accountId, userId]);
    if (!rows.length) return false;
    await tx.query("update browser_steps set status = 'declined', note = 'Stopped.' where run_id = $1 and status in ('waiting', 'allowed')", [id]);
    await queueCleanup(tx, id);
    return true;
  });
}

// ---- for the worker ---------------------------------------------------------

export async function browserRunById(db: Queryable, id: string): Promise<BrowserRun | null> {
  const [row] = await db.query("select * from browser_runs where id = $1", [id]);
  return row ? toRun(row) : null;
}

/** Change a run that is still going. False when it was stopped meanwhile. */
export async function moveBrowserRun(db: Queryable, id: string, to: { status?: "preparing" | "working" | "needs_ok"; host?: string; session?: string; part?: number; allowTyping?: string }): Promise<boolean> {
  const rows = await db.query(
    `update browser_runs set status = coalesce($2, status), host = coalesce($3, host), session = coalesce($4, session), part = coalesce($5, part),
       typing_hosts = case when $6::text is null or $6 = any(typing_hosts) then typing_hosts else typing_hosts || $6::text end, updated_at = now()
     where id = $1 and status in ${ACTIVE} returning id`,
    [id, to.status ?? null, to.host ?? null, to.session ?? null, to.part ?? null, to.allowTyping ?? null],
  );
  return rows.length > 0;
}

/** Keep the name of the machine even when the run was stopped while it was being asked for, so that the cleanup finds it. */
export async function noteBrowserSession(db: Queryable, id: string, host: string, session: string): Promise<void> {
  await db.query("update browser_runs set host = $2, session = $3 where id = $1", [id, host, session]);
}
export async function clearBrowserSession(db: Queryable, id: string): Promise<void> {
  await db.query("update browser_runs set session = null where id = $1", [id]);
}

export async function finishBrowserRun(db: Db, id: string, result: { answer: string; found: boolean } | { error: string }): Promise<void> {
  await db.tx(async (tx) => {
    const rows = "error" in result
      ? await tx.query(`update browser_runs set status = 'failed', error = $2, updated_at = now(), finished_at = now() where id = $1 and status in ${ACTIVE} returning id`, [id, result.error])
      : await tx.query(`update browser_runs set status = 'done', answer = $2, found = $3, updated_at = now(), finished_at = now() where id = $1 and status in ${ACTIVE} returning id`, [id, result.answer, result.found]);
    await tx.query("update browser_steps set status = 'failed', note = coalesce(note, 'Not finished.') where run_id = $1 and status in ('doing', 'waiting', 'allowed')", [id]);
    await queueCleanup(tx, id);
    if (rows.length) await tx.query("update browser_steps set picture = null where picture is not null and mail_account_id = (select mail_account_id from browser_runs where id = $1) and created_at < now() - make_interval(days => $2)", [id, BROWSE_PICTURE_DAYS]);
  });
}

/** Write down a step before doing it. Null when that number is taken: another job is already on it. */
export async function addBrowserStep(db: Queryable, run: BrowserRun, step: { n: number; action: BrowseAction; element: PageElement | null; label: string; question?: string; status: BrowserStepStatus; note?: string; url?: string; title?: string; usage: { model: string; tokensIn: number; tokensOut: number } }): Promise<string | null> {
  const id = `bstep_${randomUUID()}`;
  const rows = await db.query(
    `insert into browser_steps (id, run_id, mail_account_id, n, action, element, label, question, status, note, url, title, model, tokens_in, tokens_out)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) on conflict (run_id, n) do nothing returning id`,
    [id, run.id, run.accountId, step.n, JSON.stringify(step.action), step.element ? JSON.stringify(step.element) : null, step.label, step.question ?? null, step.status, step.note ?? null, step.url ?? null, step.title ?? null, step.usage.model, step.usage.tokensIn, step.usage.tokensOut],
  );
  return rows.length ? id : null;
}
/** Take a step the person allowed. Only one job gets it. */
export async function takeAllowedStep(db: Queryable, runId: string): Promise<BrowserStep | null> {
  const [row] = await db.query(`update browser_steps set status = 'doing' where run_id = $1 and status = 'allowed' returning ${STEP}`, [runId]);
  return row ? toStep(row) : null;
}
export async function settleBrowserStep(db: Queryable, id: string, result: { status: "done" | "failed" | "refused"; note?: string; url?: string; title?: string; picture?: Uint8Array | null }): Promise<void> {
  await db.query("update browser_steps set status = $2, note = coalesce($3, note), url = coalesce($4, url), title = coalesce($5, title), picture = $6 where id = $1 and status = 'doing'", [id, result.status, result.note ?? null, result.url ?? null, result.title ?? null, result.picture ? Buffer.from(result.picture) : null]);
}
