import { randomUUID } from "node:crypto";
import {
  addComment, APP_JOBS, BILLING_ENDINGS_JOB, NOTETAKER_JOBS, cancelClosure, changeTask, connectSandboxCalendar, countStopped, createApiKey, createSession, createTask, EMPTY_TASK, enqueue, findPublicPage, findSession, getClosure, getTask, memberAccess, planClosure, pruneSecurityLog, requestClosure, requestSendDraft, runClosure, runUntilEmpty, SECURITY_LOG_MONTHS, SECURITY_TICK, sweepClosing, transferOwnership, verifyApiKey, withActor, type Db,
} from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { composioDisconnect, setDisconnect } from "../src/features/security";
import { ACCOUNT, addRule, decisionFor, deliver, engineFor, fakePlanner, handlersFor, mailbox, OWNER, reset, sent, setupDb } from "./harness";
import { countRows, fillEverything, findText, NOT_PERSONAL, readSchema } from "./security-fill";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => { await reset(db); await db.query("delete from audit_events"); setDisconnect(null); });
afterAll(() => db.close());

const USER = "user_test";
const nothing = async () => {};
const drain = () => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner())), { backoffSeconds: 0 });
const status = async (id = ACCOUNT) => (await db.query("select status from mail_accounts where id = $1", [id]))[0]?.status;
const overdue = () => db.query("update account_closures set delete_after = now() - interval '1 minute'");
const tick = async () => { await enqueue(db, { type: SECURITY_TICK, key: `tick:${randomUUID()}`, maxAttempts: 1 }); await drain(); };

async function addPerson(id: string, email: string, box?: string) {
  await db.query("insert into users (id, email) values ($1, $2)", [id, email]);
  if (box) await db.query("insert into mail_accounts (id, user_id, provider, email) values ($1, $2, 'sandbox', $3)", [box, id, `${box}@elsewhere.test`]);
}
const share = (mailboxId: string, userId: string, role: string) => db.query("insert into mailbox_members (user_id, mailbox_id, role) values ($1, $2, $3)", [userId, mailboxId, role]);

/** An action in a given state in the person's mailbox. */
async function action(state: string) {
  const id = randomUUID();
  await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status) values ($1, $2, $1, $1, 'a@b.test', 'Hi', 'r', 'planned')", [`dec_${id}`, ACCOUNT]);
  await db.query("insert into actions_log (id, decision_id, position, type, tier, params, status, policy_reason, run_at) values ($1, $2, 0, 'reply', 2, '{\"body\":\"x\"}', $3, 'p', now())", [`act_${id}`, `dec_${id}`, state]);
  return `act_${id}`;
}
const stateOf = async (id: string) => (await db.query("select status from actions_log where id = $1", [id]))[0]!.status;

describe("asking for closure", () => {
  it("ends every session and stops sends, waiting actions, keys and channels at once", async () => {
    const session = await createSession(db, { userId: USER, method: "dev" });
    const key = await createApiKey(db, ACCOUNT, { name: "Sheet", scopes: ["read"] });
    const waiting = [await action("scheduled"), await action("awaiting_approval"), await action("pending")];
    const done = await action("applied");
    const send = await requestSendDraft(db, { accountId: ACCOUNT, draftId: "draft_1" });
    if (!send.ok) throw new Error("the send was not queued");
    expect(await requestClosure(db, USER)).toMatchObject({ ok: true, stopped: { sends: 1, actions: 3, keys: 1 } });
    expect(await findSession(db, session.token)).toBeNull();
    expect((await verifyApiKey(db, key.token)).ok).toBe(false);
    expect(await status()).toBe("closing");
    for (const id of waiting) expect(await stateOf(id)).toBe("cancelled");
    expect(await stateOf(done)).toBe("applied");
    expect(await db.query("select status from mailbox_batches")).toEqual([{ status: "cancelled" }]);
    expect(await requestClosure(db, USER)).toEqual({ ok: false, reason: "already" });
    await drain();
    expect(await sent(db)).toHaveLength(0);
  });

  it("rules do nothing while it waits, and work again after a sign-in cancels it", async () => {
    await addRule(db, { name: "Archive", conditions: { subject: "news" }, actions: [{ type: "archive" }] });
    await requestClosure(db, USER);
    const during = await deliver(db, { from: "x@list.test", subject: "news one", body: "." });
    await drain();
    expect(await decisionFor(db, during)).toBeUndefined();
    expect((await mailbox(db, during))!.archived).toBe(false);
    expect(await cancelClosure(db, USER)).toBe("cancelled");
    expect(await getClosure(db, USER)).toBeNull();
    expect(await status()).toBe("active");
    const later = await deliver(db, { from: "x@list.test", subject: "news two", body: "." });
    await drain();
    expect((await mailbox(db, later))!.archived).toBe(true);
    expect(await cancelClosure(db, USER)).toBe("none");
  });

  it("a send that was past its own checks is stopped by the database", async () => {
    const planned = await action("pending");
    await requestClosure(db, USER);
    // As a job would leave it that planned an email in the same moment.
    await db.query("update actions_log set status = 'pending' where id = $1", [planned]);
    await enqueue(db, { type: "execute-action", key: "late", payload: { actionId: planned }, maxAttempts: 1 });
    await drain();
    expect(await sent(db)).toHaveLength(0);
    await db.query("update actions_log set status = 'pending' where id = $1", [planned]);
    await expect(db.query("update actions_log set status = 'executing' where id = $1", [planned])).rejects.toThrow(/being closed/);
    await sweepClosing(db);
    expect(await stateOf(planned)).toBe("cancelled");
  });

  it("pauses follow-ups for good, and the database stops one that was being claimed", async () => {
    await db.query("insert into sequences (id, mail_account_id, name, status) values ('seq_1', $1, 'Follow up', 'active')", [ACCOUNT]);
    await db.query("insert into contacts (id, mail_account_id, name) values ('con_1', $1, 'Dana')", [ACCOUNT]);
    await db.query("insert into sequence_enrollments (id, mail_account_id, sequence_id, contact_id, email) values ('enr_1', $1, 'seq_1', 'con_1', 'dana@acme.test')", [ACCOUNT]);
    await db.query("insert into sequence_sends (id, mail_account_id, enrollment_id, step_id, step_number, sequence_version, mode, status, to_email, subject, body) values ('snd_1', $1, 'enr_1', 'stp_1', 1, 1, 'send', 'ready', 'dana@acme.test', 'Hi', 'Hi')", [ACCOUNT]);
    expect(await requestClosure(db, USER)).toMatchObject({ ok: true, stopped: { sequences: 1 } });
    await expect(db.query("update sequence_sends set status = 'sending' where id = 'snd_1'")).rejects.toThrow(/being closed/);
    expect(await cancelClosure(db, USER)).toBe("cancelled");
    expect(await db.query("select status, paused_reason from sequences")).toEqual([{ status: "paused", paused_reason: expect.stringContaining("being closed") }]);
  });

  it("takes the booking page offline and stops outside calendars, webhooks and tool calls, and puts back what only waited", async () => {
    await db.query("insert into booking_pages (mail_account_id, handle, host_name, enabled) values ($1, 'closing-host', 'Host', true)", [ACCOUNT]);
    const connected = await connectSandboxCalendar(db, ACCOUNT);
    expect(connected.ok).toBe(true);
    const reads = async () => (await db.query("select 1 from jobs where type = 'calendar-sync' and status = 'queued'")).length;
    expect([await reads(), (await findPublicPage(db, "closing-host")) !== null]).toEqual([1, true]);
    expect((await countStopped(db, [ACCOUNT])).booking_pages).toBe(1);
    const hook = (id: string, state: string, reason: string | null) => db.query("insert into webhooks (id, mail_account_id, name, url, events, status, paused_by, paused_reason, secret_enc, secret_hint) values ($1, $2, $1, 'https://hooks.example/x', '{action.done}', $3, 'user', $4, 'x', 'y')", [id, ACCOUNT, state, reason]);
    await hook("wh_on", "active", null);
    await hook("wh_off", "paused", "You paused it.");
    await db.query("insert into webhook_deliveries (id, webhook_id, mail_account_id, event, payload) values ('whd_1', 'wh_on', $1, 'action.done', '{}')", [ACCOUNT]);
    await db.query("insert into tool_calls (id, mail_account_id, connection_name, url, tool_name, tool_fingerprint, arguments_text, digest, status) values ('tcl_1', $1, 'T', 'https://tools.example/x', 't', 'f', '{}', 'd', 'approved')", [ACCOUNT]);
    const hooks = async () => (await db.query("select status from webhooks order by id")).map((row) => row.status);
    expect((await requestClosure(db, USER)).ok).toBe(true);
    expect([await reads(), await findPublicPage(db, "closing-host")]).toEqual([0, null]);
    expect(await hooks()).toEqual(["paused", "paused"]);
    expect((await db.query("select (select status from webhook_deliveries) as delivery, (select status from tool_calls) as call"))[0]).toEqual({ delivery: "cancelled", call: "rejected" });
    expect(await cancelClosure(db, USER)).toBe("cancelled");
    expect([await reads(), (await findPublicPage(db, "closing-host")) !== null]).toEqual([1, true]);
    expect(await hooks()).toEqual(["paused", "active"]); // wh_off, wh_on
  });

  it("puts back the status and only the channels it had paused", async () => {
    await db.query("update mail_accounts set status = 'needs_trigger' where id = $1", [ACCOUNT]);
    for (const [id, state] of [["ch_on", "active"], ["ch_off", "paused"]]) await db.query("insert into notify_channels (id, mail_account_id, kind, name, status, secret_enc, secret_hint) values ($1, $2, 'slack', $1, $3, 'x', 'y')", [id, ACCOUNT, state]);
    await requestClosure(db, USER);
    expect((await db.query("select status from notify_channels")).every((row) => row.status === "paused")).toBe(true);
    await cancelClosure(db, USER);
    expect(await status()).toBe("needs_trigger");
    expect(await db.query("select id, status from notify_channels order by id")).toEqual([{ id: "ch_off", status: "paused" }, { id: "ch_on", status: "active" }]);
  });
});

describe("mailboxes other people use", () => {
  beforeEach(async () => { await addPerson("user_mate", "mate@elsewhere.test", "acct_mate"); });

  it("the owner of a shared mailbox has to hand it over first, and is told how many people use it; nothing stops until then", async () => {
    await share(ACCOUNT, "user_mate", "member");
    expect(await requestClosure(db, USER)).toEqual({ ok: false, reason: "blocked", mailboxes: [{ email: OWNER, others: 1 }] });
    expect(await status()).toBe("active");
    expect(await transferOwnership(db, (await memberAccess(db, USER, ACCOUNT))!, "user_mate")).toMatchObject({ ok: true });
    expect(await requestClosure(db, USER)).toMatchObject({ ok: true });
    expect(await status()).toBe("active");
  });

  it("someone who is only a member leaves: the mailbox runs on, their own sends and keys stop, their name goes", async () => {
    await db.query("update users set name = 'Leaving Person' where id = $1", [USER]);
    await share("acct_mate", USER, "member");
    const me = (await memberAccess(db, USER, "acct_mate"))!;
    const queued = await withActor(me, () => requestSendDraft(db, { accountId: "acct_mate", draftId: "d_mine" }));
    const theirs = await requestSendDraft(db, { accountId: "acct_mate", draftId: "d_theirs" });
    expect([queued.ok, theirs.ok]).toEqual([true, true]);
    const key = await withActor(me, () => createApiKey(db, "acct_mate", { name: "Mine", scopes: ["read"] }));
    expect(await addComment(db, me, { threadId: "t1", body: "A remark for the team" })).toMatchObject({ ok: true });
    await db.query("insert into team_invitations (id, mail_account_id, token_hash, role, email, expires_at) values ('inv_1', 'acct_mate', 'h', 'viewer', $1, now() + interval '1 day')", [OWNER]);
    await db.query("insert into team_events (mail_account_id, actor_id, actor_name, kind, subject_id, subject_name, detail) values ('acct_mate', 'user_mate', 'Mate', 'role_changed', $1, 'Leaving Person', $2)", [USER, JSON.stringify({ handTo: USER })]);

    await db.query("insert into sequences (id, mail_account_id, name, status, responsible_user_id) values ('seq_mine', 'acct_mate', 'Mine', 'active', $1), ('seq_theirs', 'acct_mate', 'Theirs', 'active', 'user_mate')", [USER]);

    // Their name is copied into a task's history, by what they do and by being given it.
    const task = await withActor(me, () => createTask(db, "acct_mate", { ...EMPTY_TASK, title: "Call back" }));
    if (!task.ok) throw new Error("no task");
    expect(await withActor(me, () => changeTask(db, "acct_mate", task.id, { assigneeId: USER }))).toMatchObject({ ok: true });

    expect((await planClosure(db, USER)).map((entry) => [entry.id, entry.outcome]).sort()).toEqual([["acct_mate", "leave"], [ACCOUNT, "delete"]].sort());
    expect(await requestClosure(db, USER)).toMatchObject({ ok: true, stopped: { sends: 1, keys: 1 } });
    expect(await status("acct_mate")).toBe("active");
    expect(await db.query("select id, status from sequences order by id")).toEqual([{ id: "seq_mine", status: "paused" }, { id: "seq_theirs", status: "active" }]);
    expect((await verifyApiKey(db, key.token)).ok).toBe(false);
    expect((await db.query("select status from mailbox_batches where mail_account_id = 'acct_mate' order by status")).map((row) => row.status)).toEqual(["cancelled", "queued"]);
    await overdue();
    expect(await runClosure(db, USER, nothing)).toBe("deleted");
    expect(await db.query("select user_id, mailbox_id, role from mailbox_members")).toEqual([{ user_id: "user_mate", mailbox_id: "acct_mate", role: "owner" }]);
    await db.query("delete from jobs where type = $1", [SECURITY_TICK]);
    expect(await findText(db, [USER, OWNER, "Leaving Person"])).toEqual({});
    // The conversation stays readable for the others, and the open invitation cannot be used by anyone.
    expect(await db.query("select author_name, body from team_comments")).toEqual([{ author_name: "A former member", body: "A remark for the team" }]);
    expect(await getTask(db, "acct_mate", task.id)).toMatchObject({ title: "Call back", assigneeId: null, wasWith: "A former member" });
    expect((await db.query("select distinct coalesce(actor_name, detail) as name from task_events"))).toEqual([{ name: "A former member" }]);
    expect((await db.query("select revoked_at from team_invitations"))[0]!.revoked_at).not.toBeNull();
    expect((await db.query("select count(*)::int as n from mailbox_batches where requested_by = 'former-member'"))[0]!.n).toBe(1);
  });

  it("nobody can join a mailbox that is being closed; if someone is in it all the same, the closure is held", async () => {
    await requestClosure(db, USER);
    await expect(share(ACCOUNT, "user_mate", "member")).rejects.toThrow(/cannot be shared/);
    await db.query("update mail_accounts set status = 'active' where id = $1", [ACCOUNT]);
    await share(ACCOUNT, "user_mate", "member");
    await overdue();
    expect(await runClosure(db, USER, nothing)).toBe("held");
    expect(await db.query("select 1 from mail_accounts where id = $1", [ACCOUNT])).toHaveLength(1);
    expect((await getClosure(db, USER))!.heldReason).toContain(OWNER);
    expect(await cancelClosure(db, USER)).toBe("cancelled");
  });

  it("a mailbox handed to the person while they wait is not deleted from under its team", async () => {
    await share("acct_mate", USER, "admin");
    await requestClosure(db, USER);
    expect(await transferOwnership(db, (await memberAccess(db, "user_mate", "acct_mate"))!, USER)).toMatchObject({ ok: true });
    await overdue();
    expect(await runClosure(db, USER, nothing)).toBe("held");
    expect(await db.query("select 1 from mail_accounts")).toHaveLength(2);
  });
});

describe("the deletion", () => {
  it("waits for its day", async () => {
    await requestClosure(db, USER);
    await tick();
    expect(await db.query("select 1 from users")).toHaveLength(1);
    expect(await runClosure(db, USER, nothing)).toBe("waiting");
  });

  it("leaves no row about the person in any table of the real schema, and everyone else's rows as they were", async () => {
    await addPerson("user_mate", "mate@elsewhere.test", "acct_mate");
    const theirs = await fillEverything(db, { userId: "user_mate", mailboxId: "acct_mate", mark: "zzmate" });
    await db.query("delete from account_closures");
    await db.query("insert into audit_events (user_id, kind, detail) values ('user_mate', 'member_added', $1)", [JSON.stringify({ who: OWNER, id: USER })]);
    const before = await countRows(db);
    const mine = await fillEverything(db, { userId: USER, mailboxId: ACCOUNT, mark: "zzleaver" });
    // Every table got a row, so an empty result below means something. A new table that cannot be filled must be looked at.
    expect({ mine: mine.missed, theirs: theirs.missed }).toEqual({ mine: {}, theirs: {} });
    const texts = ["zzleaver", USER, ACCOUNT, OWNER];
    expect(Object.keys(await findText(db, texts)).length).toBeGreaterThan(100);
    await db.query("delete from account_closures where user_id = $1", [USER]);

    expect(await requestClosure(db, USER)).toMatchObject({ ok: true });
    await overdue();
    expect(await runClosure(db, USER, nothing)).toBe("deleted");
    // Giving the access to their apps back comes after: it names only the connection, which is gone here, and the account at Composio.
    // So does calling a notetaker out of a call it is in: that job names only the visit at Recall.ai.
    await db.query("delete from jobs where type = any($1)", [[SECURITY_TICK, BILLING_ENDINGS_JOB, APP_JOBS.disconnect, NOTETAKER_JOBS.leave]]);
    expect(await findText(db, texts)).toEqual({});
    // Its own rows aside: mail_accounts, mailbox_members, users and the company had one for this person before the filling.
    // Two are meant to stay until Stripe confirms: the ids of the subscription and of the open purchase, without which nobody could stop a charge.
    expect(await countRows(db)).toEqual({ ...before, users: 1, mail_accounts: 1, mailbox_members: 1, organizations: before.organizations! - 1, organization_members: before.organization_members! - 1, billing_endings: before.billing_endings! + 2 });
    expect(await runClosure(db, USER, nothing)).toBe("gone");
  });

  it("every table leads back to a person or a mailbox by a foreign key that deletes, or is known not to", async () => {
    const { columns } = await readSchema(db);
    const cascades = await db.query<{ child: string; parent: string }>("select conrelid::regclass::text as child, confrelid::regclass::text as parent from pg_constraint where contype = 'f' and confdeltype = 'c'");
    const reached = new Set(["users"]);
    for (let size = 0; size !== reached.size; ) {
      size = reached.size;
      for (const { child, parent } of cascades) if (reached.has(parent)) reached.add(child);
    }
    // audit_events and jobs are deleted by name in account-closure.ts. A company goes, with its invitations and the history of its plan, when nobody and no mailbox is left in it.
    expect([...columns.keys()].filter((table) => !reached.has(table)).sort()).toEqual(["audit_events", "jobs", "organizations", "organization_invitations", "billing_history", "slack_workspaces", ...NOT_PERSONAL].sort());
  });

  it("carries on after an interruption, and asks the provider again until it answers", async () => {
    await db.query("insert into mail_accounts (id, user_id, provider, email, external_id) values ('acct_real', $1, 'composio', 'real@mycompany.com', 'ca_1')", [USER]);
    await requestClosure(db, USER);
    await overdue();
    const calls: string[] = [];
    let fails = 2;
    setDisconnect(async (box) => {
      if (box.provider !== "composio") return;
      calls.push(box.externalId!);
      if (fails-- > 0) throw new Error("no answer");
    });
    await tick();
    // The first mailbox is gone, the second is not, and a sign-in is now too late.
    expect(await getClosure(db, USER)).toMatchObject({ status: "deleting", lastError: "no answer" });
    expect(await cancelClosure(db, USER)).toBe("deleting");
    expect((await db.query("select id from mail_accounts")).map((row) => row.id)).toEqual(["acct_real"]);
    await tick();
    await tick();
    expect(calls).toEqual(["ca_1", "ca_1", "ca_1"]);
    expect(await db.query("select 1 from users")).toHaveLength(0);
    expect(await db.query("select 1 from mail_accounts")).toHaveLength(0);
  });

  it("three workers at once end in one deletion", async () => {
    await requestClosure(db, USER);
    await overdue();
    const results = await Promise.allSettled([runClosure(db, USER, nothing), runClosure(db, USER, nothing), runClosure(db, USER, nothing)]);
    expect(results.filter((result) => result.status === "fulfilled" && result.value === "deleted")).toHaveLength(1);
    expect(await db.query("select 1 from users")).toHaveLength(0);
  });

  it("the call that ends a connection goes to one fixed address and treats 'already gone' as done", async () => {
    const seen: string[] = [];
    const answer = (code: number) => (async (url: string, init: RequestInit) => { seen.push(`${init.method} ${url}`); return new Response(null, { status: code }); }) as unknown as typeof fetch;
    const box = { id: "m", provider: "composio", externalId: "ca/../x" };
    const env = { COMPOSIO_API_KEY: ["not", "real"].join("-") };
    await composioDisconnect(env, answer(204))(box);
    await composioDisconnect(env, answer(404))(box);
    await expect(composioDisconnect(env, answer(500))(box)).rejects.toThrow(/500/);
    await composioDisconnect(env, answer(500))({ ...box, provider: "sandbox" });
    expect(seen).toHaveLength(3);
    expect(new Set(seen).size).toBe(1);
    expect(seen[0]).toMatch(/^DELETE https:\/\/backend\.composio\.dev\/api\/v3[^ ]*\/connected_accounts\/ca%2F\.\.%2Fx/);
  });
});

describe("the limit on account events", () => {
  it("removes events and sign-ins older than twelve months, everyone's, and nothing newer", async () => {
    expect(SECURITY_LOG_MONTHS).toBe(12);
    for (const [user, age] of [[USER, "13 months"], [USER, "11 months"], [null, "13 months"]]) await db.query("insert into audit_events (user_id, kind, at) values ($1, 'sign_in', now() - $2::interval)", [user, age]);
    for (const age of ["13 months", "11 months"]) await db.query("insert into sign_ins (user_id, kind, method, at) values ($1, 'signed_in', 'dev', now() - $2::interval)", [USER, age]);
    expect(await pruneSecurityLog(db, new Date(), 1)).toBe(3);
    expect(await db.query("select 1 from audit_events")).toHaveLength(1);
    expect(await db.query("select 1 from sign_ins")).toHaveLength(1);
  });
});
