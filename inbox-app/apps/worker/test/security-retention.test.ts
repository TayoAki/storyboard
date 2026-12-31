import { randomUUID } from "node:crypto";
import {
  aiSeenForMessage, aiSeenTotals, blockDomain, blockedDomainsRuleId, blockedDomainsRuleState, buildPersonalExport, cleanDomain, enqueue, fillSecuritySample, listAiSeen, listRetention, listRetentionRuns, previewRetention, REMOVED_TEXT,
  RETENTION_KINDS, runRetention, runUntilEmpty, saveRetention, SECURITY_TICK, startRetentionRun, trustSender, unblockDomain, type Db,
} from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ACCOUNT, actionsFor, addRule, decisionFor, deliver, engineFor, fakePlanner, handlersFor, mailbox, OWNER, reset, setupDb } from "./harness";
import { countRows } from "./security-fill";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const drain = () => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner())), { backoffSeconds: 0 });
const tick = async () => { await enqueue(db, { type: SECURITY_TICK, key: `t:${randomUUID()}`, maxAttempts: 1 }); await drain(); };
const count = async (id: string, days: number) => (await previewRetention(db, ACCOUNT, id, days))!.count;

/** One handled email of a given age, with one action. */
async function handled(age: number, options: { decision?: string; action?: string; appliedAgo?: number | null; undoneAgo?: number; account?: string } = {}) {
  const id = randomUUID();
  const { decision = "applied", action = "applied", appliedAgo = age, account = ACCOUNT } = options;
  await db.query(
    `insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status, created_at)
     values ($1, $2, $3, $3, 'someone@old.test', 'An old subject', 'A reason', $4, now() - $5 * interval '1 day')`,
    [`dec_${id}`, account, `m_${id}`, decision, age],
  );
  await db.query(
    `insert into actions_log (id, decision_id, position, type, tier, params, status, policy_reason, applied_at, undone_at)
     values ($1, $2, 0, 'archive', 1, '{}', $3, 'p', now() - $4 * interval '1 day', now() - $5 * interval '1 day')`,
    [`act_${id}`, `dec_${id}`, action, appliedAgo, options.undoneAgo ?? null],
  );
  return { decision: `dec_${id}`, action: `act_${id}`, message: `m_${id}` };
}
const remains = async (id: string) => (await db.query("select subject from decisions where id = $1", [id]))[0]!.subject !== REMOVED_TEXT;

describe("retention", () => {
  it("is off for every kind until someone turns it on, and the hourly job then removes nothing", async () => {
    const old = await handled(900);
    expect((await listRetention(db, ACCOUNT)).map((kind) => kind.enabled)).toEqual(RETENTION_KINDS.map(() => false));
    await tick();
    expect(await remains(old.decision)).toBe(true);
    expect(await listRetentionRuns(db, ACCOUNT)).toEqual([]);
  });

  it("removes exactly what the preview counted, and nothing that is pending or can still be undone", async () => {
    const goes = [await handled(200), await handled(91), await handled(400, { decision: "undone", action: "undone", undoneAgo: 300 }), await handled(120, { decision: "failed", action: "failed", appliedAgo: null })];
    const queued = await handled(200);
    await enqueue(db, { type: "undo-action", key: "undo:x", payload: { actionId: queued.action }, runAt: new Date(Date.now() + 3600_000) });
    const stays = [
      await handled(89), queued,
      await handled(200, { decision: "awaiting_approval", action: "awaiting_approval", appliedAgo: null }),
      await handled(200, { decision: "scheduled", action: "scheduled", appliedAgo: null }),
      await handled(200, { decision: "partial", action: "unknown", appliedAgo: null }),
      await handled(200, { action: "pending", appliedAgo: null }),
      await handled(200, { appliedAgo: 5 }), // approved last week: Undo is protected
      await handled(200, { undoneAgo: 3 }),
    ];
    await db.query("insert into users (id, email) values ('user_b', 'b@else.test')");
    await db.query("insert into mail_accounts (id, user_id, provider, email) values ('acct_b', 'user_b', 'sandbox', 'b@else.test')");
    const theirs = await handled(500, { account: "acct_b" });
    await deliver(db, { from: "a@b.test", subject: "In the mailbox", body: "." });
    const mail = await db.query("select * from sandbox_messages");

    const preview = (await previewRetention(db, ACCOUNT, "decisions", 90))!;
    expect([preview.count, preview.kept]).toEqual([goes.length, stays.length - 1]);
    const run = await startRetentionRun(db, ACCOUNT, { kind: "decisions", days: 90, cutoff: preview.cutoff, trigger: "now", expected: preview.count });
    expect(await startRetentionRun(db, ACCOUNT, { kind: "decisions", days: 90, trigger: "now" })).toBeNull(); // one at a time
    let rounds = 0;
    await runRetention(db, run!, async () => { rounds++; }, 3);
    expect(rounds).toBe(2); // three, then one
    expect((await listRetentionRuns(db, ACCOUNT))[0]).toMatchObject({ status: "done", removed: goes.length, expected: goes.length });
    for (const row of goes) {
      expect(await remains(row.decision)).toBe(false);
      expect(await actionsFor(db, row.message)).toEqual([]);
    }
    for (const row of [...stays, theirs]) expect(await remains(row.decision)).toBe(true);
    expect(await count("decisions", 90)).toBe(0);
    expect(await db.query("select * from sandbox_messages")).toEqual(mail);
  });

  it("an email whose record was emptied is not handled a second time", async () => {
    await addRule(db, { name: "Archive", conditions: { subject: "news" }, actions: [{ type: "archive" }] });
    const id = await deliver(db, { from: "x@list.test", subject: "news", body: "." });
    await drain();
    await db.query("update decisions set created_at = now() - interval '200 days'");
    await db.query("update actions_log set applied_at = now() - interval '200 days'");
    await runRetention(db, (await startRetentionRun(db, ACCOUNT, { kind: "decisions", days: 90, trigger: "now" }))!);
    const before = await decisionFor(db, id);
    expect(before.subject).toBe(REMOVED_TEXT);
    await enqueue(db, { type: "process-message", key: "again", payload: { accountId: ACCOUNT, messageId: id } });
    await drain();
    expect(await decisionFor(db, id)).toEqual(before);
    expect(await actionsFor(db, id)).toEqual([]);
  });

  it("keeps an email that waits for a digest, and a digest it empties does not make its emails come round again", async () => {
    const [waiting, told] = [await handled(200), await handled(200)];
    for (const [n, row] of [waiting, told].entries()) await db.query(
      `insert into digest_items (id, mail_account_id, action_id, decision_id, message_id, rule_name, from_email, subject, left_inbox) values ($1, $2, $3, $4, $5, 'r', 'a@b.test', 's', true)`,
      [`item_${n}`, ACCOUNT, row.action, row.decision, row.message],
    );
    await db.query("insert into digests (id, mail_account_id, kind, day, status, recipient, subject, body, content, created_at) values ('dig_1', $1, 'daily', current_date - 200, 'sent', $2, 'Your day', 'Text', '{\"sections\":[{\"id\":\"items\"}],\"totals\":{\"a\":1}}', now() - interval '200 days')", [ACCOUNT, OWNER]);
    await db.query("insert into digest_item_runs (item_id, run_id) values ('item_1', 'dig_1')");
    await runRetention(db, (await startRetentionRun(db, ACCOUNT, { kind: "digests", days: 90, trigger: "now" }))!);
    expect((await db.query("select subject, body, content from digests"))[0]).toEqual({ subject: REMOVED_TEXT, body: REMOVED_TEXT, content: { sections: [], totals: { a: 1 } } });
    expect(await db.query("select 1 from digest_item_runs")).toHaveLength(1);
    expect(await count("digests", 90)).toBe(0);
    await runRetention(db, (await startRetentionRun(db, ACCOUNT, { kind: "decisions", days: 90, trigger: "now" }))!);
    expect([await remains(waiting.decision), await remains(told.decision)]).toEqual([true, false]);
  });

  it("removes old rows of every other kind, and leaves unfinished ones", async () => {
    const at = "now() - interval '200 days'";
    await db.query(`insert into assistant_threads (id, mail_account_id, title, created_at, updated_at) values ('t_done', $1, 'x', ${at}, ${at}), ('t_open', $1, 'x', ${at}, ${at}), ('t_new', $1, 'x', now(), now())`, [ACCOUNT]);
    await db.query("insert into assistant_messages (id, thread_id, role, content, status) values ('m_open', 't_open', 'assistant', 'x', 'done')");
    await db.query("insert into assistant_proposals (id, message_id, position, kind, payload, status) values ('p_open', 'm_open', 0, 'create_rule', '{}', 'open')");
    await db.query(`insert into lab_runs (id, mail_account_id, kind, status, created_at) values ('l_done', $1, 'recent', 'done', ${at}), ('l_busy', $1, 'recent', 'queued', ${at})`, [ACCOUNT]);
    await db.query(`insert into inbound_events (mail_account_id, provider, provider_event_id, payload, received_at, message_id) values ($1, 'sandbox', 'e1', '{}', ${at}, 'm1'), ($1, 'sandbox', 'e2', '{}', ${at}, 'm2')`, [ACCOUNT]);
    await enqueue(db, { type: "process-message", key: "p2", payload: { accountId: ACCOUNT, messageId: "m2" }, runAt: new Date(Date.now() + 3600_000) });
    for (const [kind, left] of [["assistant", 2], ["tests", 1], ["notices", 1]] as const) {
      expect(await count(kind, 90), kind).toBe(1);
      await runRetention(db, (await startRetentionRun(db, ACCOUNT, { kind, days: 90, trigger: "now" }))!);
      expect((await listRetention(db, ACCOUNT)).find((entry) => entry.id === kind)!.stored, kind).toBe(left);
    }
    // The conditions of the remaining kinds are valid on the real schema.
    for (const kind of RETENTION_KINDS) expect(await count(kind.id, 30), kind.id).toBeGreaterThanOrEqual(0);
  });

  it("removes old meeting preparations, and never the meeting", async () => {
    await db.query("insert into meetings (id, mail_account_id, origin, title, starts_at, ends_at) values ('mt_1', $1, 'own', 'Kick-off', now(), now() + interval '1 hour')", [ACCOUNT]);
    await db.query(`insert into meeting_briefs (id, mail_account_id, meeting_id, status, created_at) values
      ('old', $1, 'mt_1', 'done', now() - interval '90 days'), ('new', $1, 'mt_1', 'done', now()), ('busy', $1, 'mt_1', 'working', now() - interval '90 days')`, [ACCOUNT]);
    expect(await previewRetention(db, ACCOUNT, "meeting_briefs", 60)).toMatchObject({ count: 1, kept: 1 });
    await startRetentionRun(db, ACCOUNT, { kind: "meeting_briefs", days: 60, trigger: "now" });
    await drain();
    expect((await db.query("select id from meeting_briefs order by id")).map((row) => row.id)).toEqual(["busy", "new"]);
    expect(await db.query("select id from meetings")).toHaveLength(1);
  });

  it("runs once a day when it is on, and stops when it is turned off half-way", async () => {
    await saveRetention(db, ACCOUNT, { kind: "decisions", enabled: true, days: 90 });
    const first = await handled(200);
    await tick();
    expect(await remains(first.decision)).toBe(false);
    const second = await handled(200);
    await tick();
    expect(await remains(second.decision)).toBe(true); // tomorrow
    expect(await listRetentionRuns(db, ACCOUNT)).toHaveLength(1);

    const run = (await startRetentionRun(db, ACCOUNT, { kind: "decisions", days: 90, trigger: "schedule" }))!;
    await handled(200);
    await runRetention(db, run, () => saveRetention(db, ACCOUNT, { kind: "decisions", enabled: false, days: 90 }), 1);
    expect((await listRetentionRuns(db, ACCOUNT)).find((entry) => entry.id === run)).toMatchObject({ status: "stopped", removed: 1 });
    expect(await count("decisions", 90)).toBe(1);
  });

  it("refuses a time under thirty days", async () => {
    expect(await saveRetention(db, ACCOUNT, { kind: "decisions", enabled: true, days: 29 })).toBe(false);
    expect(await previewRetention(db, ACCOUNT, "decisions", 1)).toBeNull();
    expect(await startRetentionRun(db, ACCOUNT, { kind: "sandbox_messages", days: 90, trigger: "now" })).toBeNull();
  });
});

describe("blocked domains and trusted senders", () => {
  it("reads a domain from what people type", () => {
    for (const text of ["Shop.example", "@shop.example", "news@shop.example", "https://shop.example/x?y"]) expect(cleanDomain(text)).toBe("shop.example");
    for (const text of ["shop", "a b.example", "*.example", "", "-x.example"]) expect(cleanDomain(text), text).toBeNull();
  });

  it("archives mail from the domain, except from an address that is trusted, and can be undone like any rule", async () => {
    expect(await blockDomain(db, { id: ACCOUNT, email: OWNER }, "noise.test")).toMatchObject({ ok: true, added: true });
    await trustSender(db, ACCOUNT, "good@noise.test");
    const [bad, good, other] = [await deliver(db, { from: "x@noise.test", subject: "a", body: "." }), await deliver(db, { from: "good@noise.test", subject: "b", body: "." }), await deliver(db, { from: "x@noise.test.org", subject: "c", body: "." })];
    await drain();
    expect((await mailbox(db, bad))!.archived).toBe(true);
    for (const id of [good, other]) expect((await mailbox(db, id))!.archived).toBe(false);
    expect((await actionsFor(db, bad)).every((action) => action.inverse !== null)).toBe(true);
    expect(await unblockDomain(db, ACCOUNT, "noise.test")).toBe(true);
    expect(await blockedDomainsRuleState(db, ACCOUNT)).toEqual({ exists: false, enabled: false });
    const after = await deliver(db, { from: "x@noise.test", subject: "d", body: "." });
    await drain();
    expect((await mailbox(db, after))!.archived).toBe(false);
  });

  it("refuses the person's own domain and services everybody uses", async () => {
    for (const domain of ["mycompany.com", "gmail.com"]) expect(await blockDomain(db, { id: ACCOUNT, email: OWNER }, domain)).toMatchObject({ ok: false });
    expect(await db.query("select 1 from rules where id = $1", [blockedDomainsRuleId(ACCOUNT)])).toHaveLength(0);
  });
});

describe("what the AI has seen, and the export", () => {
  it("lists what is recorded, per email and in total, and only this mailbox's", async () => {
    expect(await fillSecuritySample(db, { id: ACCOUNT, email: OWNER })).toBeGreaterThan(40);
    expect(await fillSecuritySample(db, { id: ACCOUNT, email: OWNER })).toBe(0);
    const { rows, total } = await listAiSeen(db, ACCOUNT, { limit: 5 });
    expect([rows.length, total]).toEqual([5, 28]);
    expect((await listAiSeen(db, ACCOUNT, { search: "100%" })).total).toBe(0);
    expect((await listAiSeen(db, ACCOUNT, { search: "price LIST" })).total).toBe(7);
    expect(await aiSeenForMessage(db, ACCOUNT, rows[0]!.messageId!)).toHaveLength(1);
    expect(await aiSeenForMessage(db, "acct_other", rows[0]!.messageId!)).toEqual([]);
    expect((await aiSeenTotals(db, ACCOUNT)).map((row) => [row.use, row.calls]).sort()).toEqual([["assistant", 3], ["rules", 28]]);
  });

  it("holds every row of the person and their own mailboxes, no secrets, and nothing of a mailbox they were only invited to", async () => {
    const { fillEverything } = await import("./security-fill");
    await db.query("insert into users (id, email) values ('user_mate', 'mate@else.test')");
    await db.query("insert into mail_accounts (id, user_id, provider, email) values ('acct_mate', 'user_mate', 'sandbox', 'mate@else.test')");
    await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ('user_test', 'acct_mate', 'viewer')");
    await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status) values ('dec_m', 'acct_mate', 'm', 'm', 'a@b.test', 'zzprivate', 'r', 'applied')");
    const { filled } = await fillEverything(db, { userId: "user_test", mailboxId: ACCOUNT, mark: "zzmine" });
    const file = (await buildPersonalExport(db, "user_test"))!;
    const text = JSON.stringify(file);
    expect(text).not.toContain("zzprivate");
    expect(file.notExported.map((entry) => entry.email)).toEqual(["mate@else.test"]);
    const have = new Set([...Object.keys(file.tables), ...file.mailboxes.flatMap((box) => Object.keys(box.tables))]);
    // session_confirmations is one time per signed-in device, good for ten minutes, and hangs from a session that is in the file.
    expect(filled.filter((table) => !have.has(table) && !["users", "mail_accounts", "session_confirmations"].includes(table))).toEqual([]);
    const counts = await countRows(db);
    for (const table of Object.keys(file.tables)) expect(file.tables[table]!.length, table).toBeLessThanOrEqual(counts[table]!);
    for (const column of ["secret_enc", "token_hash", "key_hash", "code_hash"]) expect(text, column).not.toMatch(new RegExp(`"${column}":"zz`));
  });
});
