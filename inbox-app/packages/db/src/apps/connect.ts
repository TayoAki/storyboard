import { randomUUID } from "node:crypto";
import { recordAudit } from "../auth";
import { planLimitProblem } from "../billing/limits";
import type { Db, Queryable } from "../db";
import { memberMay } from "../mailboxes";
import { enqueue } from "../queue";
import { getConnection, MAX_APPS, queueCheck, type ToolResult } from "../tools/connections";
import { getApp, signInConfig } from "./catalogue";
import { appAddress, AppsError, appUser, type AppsClient } from "./client";

/**
 * Connecting an app. The person signs in (or pastes a key) on Composio's page;
 * only the id of the connected account is kept here. It becomes a connection
 * when Composio itself says that the account is active and ours.
 */
export const APP_JOBS = { disconnect: "app-disconnect", leftover: "app-leftover" } as const;
export const APP_CALLBACK = "/api/apps/callback";
const ATTEMPT_MINUTES = 30;
/** Screens of the app, other than the one of the connected app itself, that a sign-in can start from and comes back to. */
export const APP_BACKS = ["/attachments", "/channels/teams"] as const;
export type AppBack = (typeof APP_BACKS)[number];

type Started = ToolResult<{ url?: string; connectionId?: string }>;
const problemOf = (error: unknown) => (error instanceof AppsError ? error.message : "The app could not be reached. Try again in a moment.");

/** Why one more app cannot be connected, or null. */
async function full(tx: Queryable, accountId: string): Promise<string | null> {
  await tx.query("select 1 from mail_accounts where id = $1 for update", [accountId]);
  const [held] = await tx.query<{ n: number }>("select count(*)::int as n from tool_connections where mail_account_id = $1 and app is not null", [accountId]);
  if (held!.n >= MAX_APPS) return `You can connect up to ${MAX_APPS} apps. Disconnect one first.`;
  return planLimitProblem(tx, accountId, "apps");
}
async function save(tx: Queryable, input: { id: string; accountId: string; app: { slug: string; name: string; managed: boolean }; appAccountId: string | null }) {
  const [same] = await tx.query<{ n: number }>("select count(*)::int as n from tool_connections where mail_account_id = $1 and app = $2", [input.accountId, input.app.slug]);
  // A well-known app that was signed in to can be looked into by the assistant from the start; the switch is on the app's screen.
  await tx.query("insert into tool_connections (id, mail_account_id, name, url, app, app_account_id, lookups) values ($1,$2,$3,$4,$5,$6,$7)",
    [input.id, input.accountId, same!.n ? `${input.app.name.slice(0, 54)} ${same!.n + 1}` : input.app.name.slice(0, 60), appAddress(input.app.slug, input.appAccountId), input.app.slug, input.appAccountId, input.app.managed]);
  await queueCheck(tx, input.accountId, input.id);
}

/** `again`: sign in once more for a connection that stopped working. */
export async function startApp(db: Db, client: AppsClient, input: { accountId: string; userId: string; slug: string; origin: string; again?: string; back?: AppBack }): Promise<Started> {
  const app = await getApp(db, input.slug);
  if (!app) return { ok: false, error: "That app is not in the list." };
  const before = input.again ? await getConnection(db, input.accountId, input.again) : null;
  if (input.again && before?.app !== app.slug) return { ok: false, error: "That connection was not found." };
  if (app.way === "open") {
    return db.tx(async (tx) => {
      const problem = await full(tx, input.accountId);
      if (problem) return { ok: false as const, error: problem };
      const [same] = await tx.query<{ id: string }>("select id from tool_connections where mail_account_id = $1 and app = $2", [input.accountId, app.slug]);
      if (same) return { ok: true as const, connectionId: same.id };
      const id = `tcn_${randomUUID()}`;
      await save(tx, { id, accountId: input.accountId, app, appAccountId: null });
      return { ok: true as const, connectionId: id };
    });
  }
  if (!app.ready) return { ok: false, error: `${app.name} only lets registered apps in. Whoever runs this app has to register it there first.` };
  if (!before) {
    const problem = await db.tx((tx) => full(tx, input.accountId));
    if (problem) return { ok: false, error: problem };
  }
  const [open] = await db.query<{ n: number }>("select count(*)::int as n from app_connect_attempts where mail_account_id = $1 and created_at > now() - interval '1 hour'", [input.accountId]);
  if (open!.n >= 40) return { ok: false, error: "That is a lot of tries in one hour. Try again later." };
  const id = `apc_${randomUUID()}`;
  const connectionId = before?.id ?? `tcn_${randomUUID()}`;
  try {
    const link = await client.link({ configId: await signInConfig(db, client, app), connectionId, returnTo: `${input.origin}${APP_CALLBACK}?attempt=${id}` });
    await db.tx(async (tx) => {
      await tx.query(`insert into app_connect_attempts (id, connection_id, mail_account_id, user_id, app, app_account_id, back, expires_at) values ($1,$2,$3,$4,$5,$6,$7, now() + interval '${ATTEMPT_MINUTES} minutes')`, [id, connectionId, input.accountId, input.userId, app.slug, link.appAccountId, input.back ?? null]);
      // Somebody who closes the page half way leaves an account behind at Composio. It is cleared away.
      await enqueue(tx, { type: APP_JOBS.leftover, key: `${APP_JOBS.leftover}:${id}`, payload: { connectionId, appAccountId: link.appAccountId }, runAt: new Date(Date.now() + (ATTEMPT_MINUTES + 30) * 60_000) });
    });
    return { ok: true, url: link.url };
  } catch (error) {
    return { ok: false, error: problemOf(error) };
  }
}

/**
 * The browser is back. What the address says proves nothing: the attempt must
 * be this person's, unused and in time, and Composio is asked about the account.
 */
export async function finishApp(db: Db, client: AppsClient, input: { attemptId: string | null; userId: string }): Promise<{ ok: true; app: string; connectionId: string; accountId: string; back: AppBack | null } | { ok: false; app: string | null; error: string; back?: AppBack | null }> {
  const [attempt] = input.attemptId
    ? await db.query("update app_connect_attempts set status = 'completing' where id = $1 and user_id = $2 and status = 'pending' and expires_at > now() returning *", [input.attemptId, input.userId]) : [];
  if (!attempt) return { ok: false, app: null, error: "That sign-in was used already, took too long, or was started by somebody else. Start it again." };
  const end = (status: "connected" | "failed", error: string | null) => db.query("update app_connect_attempts set status = $2, error = $3, finished_at = now() where id = $1", [attempt.id, status, error]);
  const fail = async (error: string) => {
    await end("failed", error);
    await client.disconnect(attempt.connection_id, attempt.app_account_id).catch(() => {}); // the leftover job tries again
    return { ok: false as const, app: attempt.app as string, error, back: attempt.back as AppBack | null };
  };
  try {
    const account = await client.account(attempt.app_account_id);
    if (!account || account.user !== appUser(attempt.connection_id) || account.app !== attempt.app) return await fail("Composio does not know this sign-in.");
    if (account.status !== "ACTIVE") return await fail(account.reason ? `The sign-in was not completed: ${account.reason}` : "The sign-in was not completed.");
  } catch (error) {
    return await fail(problemOf(error));
  }
  const app = await getApp(db, attempt.app);
  const problem = await db.tx(async (tx) => {
    // The person may have lost their place in the mailbox while they were away.
    if (!(await memberMay(tx, input.userId, attempt.mail_account_id, "mailbox"))) return "You can no longer change what this mailbox is connected to.";
    const [now] = await tx.query("select id from tool_connections where id = $1 and mail_account_id = $2 for update", [attempt.connection_id, attempt.mail_account_id]);
    if (now) {
      await tx.query("update tool_connections set url = $2, app_account_id = $3, status = 'checking', error = null, updated_at = now() where id = $1", [now.id, appAddress(attempt.app, attempt.app_account_id), attempt.app_account_id]);
      await queueCheck(tx, attempt.mail_account_id, now.id);
      return null;
    }
    const over = await full(tx, attempt.mail_account_id);
    if (over) return over;
    await save(tx, { id: attempt.connection_id, accountId: attempt.mail_account_id, app: { slug: attempt.app, name: app?.name ?? attempt.app, managed: app?.managed ?? false }, appAccountId: attempt.app_account_id });
    return null;
  });
  if (problem) return fail(problem);
  await end("connected", null);
  await recordAudit(db, { userId: input.userId, kind: "app_connected", detail: { mailboxId: attempt.mail_account_id, app: attempt.app, connectionId: attempt.connection_id } });
  return { ok: true, app: attempt.app, connectionId: attempt.connection_id, accountId: attempt.mail_account_id, back: attempt.back };
}

/** Whether a connection still stands on this account at Composio. Then it is not a leftover. */
export async function accountInUse(db: Queryable, appAccountId: string): Promise<boolean> {
  return (await db.query("select 1 from tool_connections where app_account_id = $1", [appAccountId])).length > 0;
}

export async function setLookups(db: Queryable, accountId: string, id: string, on: boolean): Promise<ToolResult> {
  const rows = await db.query("update tool_connections set lookups = $3, updated_at = now() where id = $1 and mail_account_id = $2 and app is not null returning id", [id, accountId, on]);
  return rows.length ? { ok: true } : { ok: false, error: "That connection was not found." };
}
