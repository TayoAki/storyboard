import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getMailboxBatch, listSnoozes, moveSnooze, requestBatchUndo, returnSnooze, snoozeThreads, type Db } from "@app/db";
import { snoozeUntil } from "@app/core";
import type { MailProvider } from "@app/mail";
import { ACCOUNT, deliver, mailbox, reset, setupDb } from "./harness";
import { drain, items, look, seen, startWatching, watch } from "./learning-helpers";

let db: Db;
beforeAll(async () => void (db = await setupDb()));
beforeEach(async () => { await reset(db); await startWatching(db); });
afterAll(() => db.close());

const HOUR = 3_600_000;
const noModel = { classify: async () => ({ ruleId: null, confidence: 1, reason: "none" }) } as any;
const mail = async (extra = {}) => { const id = await deliver(db, { from: "ann@acme.test", subject: "Offer", body: "Please look", threadId: "t1", ...extra }); await drain(db, noModel); return id; };
const snooze = async (threadId = "t1", hours = 5) => { const done = await snoozeThreads(db, { accountId: ACCOUNT, until: new Date(Date.now() + hours * HOUR), threads: [{ threadId, subject: "Offer", who: "Ann" }] }); if (!done.ok) throw new Error(done.error); return done; };
/** Let the time of everything snoozed come, however many wake-ups there are. */
const later = async () => { await db.query("update mail_snoozes set until = now() - interval '1 second' where status = 'waiting'"); await db.query("update jobs set run_at = now() where status = 'queued'"); };
const batches = (label: string) => db.query("select id from mailbox_batches where label like $1", [`${label}%`]);

describe("snoozing a conversation", () => {
  it("leaves the inbox, comes back on time, unread, exactly once, and the app does not take it for the user's own doing", async () => {
    const id = await mail();
    await db.query("update sandbox_messages set is_read = true");
    const before = (await watch(db)).ownChanges;
    await snooze();
    await drain(db);
    expect(await mailbox(db, id)).toMatchObject({ archived: true });
    expect((await listSnoozes(db, ACCOUNT)).waiting).toMatchObject([{ threadId: "t1", subject: "Offer", who: "Ann", status: "waiting" }]);

    await later();
    // The same wake-up three times over, as after a crash.
    for (let n = 0; n < 2; n++) await db.query("insert into jobs (type, key, payload) select type, $1, payload from jobs where type = 'mail-snooze-return' limit 1", [`again:${randomUUID()}`]);
    await Promise.all([drain(db), drain(db)]);
    expect(await mailbox(db, id)).toMatchObject({ archived: false, isRead: false });
    expect(await batches("Back from snooze")).toHaveLength(1);
    expect((await listSnoozes(db, ACCOUNT))).toMatchObject({ waiting: [], recent: [{ status: "returned", returnedBecause: "time", returnFailed: false }] });

    await look(db);
    expect(await seen(db)).toEqual([]);
    expect(await items(db)).toEqual([]);
    expect((await watch(db)).ownChanges - before).toBe(2);
  });

  it("does not come back before its time, and a moved time holds", async () => {
    const id = await mail();
    await snooze();
    await drain(db);
    const [waiting] = (await listSnoozes(db, ACCOUNT)).waiting;
    // The first wake-up fires although the time was moved.
    expect(await moveSnooze(db, { accountId: ACCOUNT, id: waiting!.id, until: new Date(Date.now() + 48 * HOUR) })).toEqual({ ok: true });
    await db.query("update jobs set run_at = now() where status = 'queued'");
    await drain(db);
    expect(await mailbox(db, id)).toMatchObject({ archived: true });
    expect((await listSnoozes(db, ACCOUNT)).waiting).toHaveLength(1);
    expect(await moveSnooze(db, { accountId: "acct_x", id: waiting!.id, until: new Date(Date.now() + HOUR) })).toMatchObject({ ok: false, missing: true });
  });

  it("comes back at once when somebody writes in it", async () => {
    const id = await mail();
    await snooze();
    await drain(db);
    await mail({ subject: "Re: Offer" });
    expect(await mailbox(db, id)).toMatchObject({ archived: false });
    expect((await listSnoozes(db, ACCOUNT)).recent).toMatchObject([{ returnedBecause: "new_mail" }]);
    await later();
    await drain(db);
    expect(await batches("Back from snooze")).toHaveLength(1);
  });

  it("only one of two people bringing it back at once does", async () => {
    await mail();
    await snooze();
    await drain(db);
    const [{ id }] = (await listSnoozes(db, ACCOUNT)).waiting as [{ id: string }];
    const results = await Promise.all([1, 2, 3].map(() => returnSnooze(db, { accountId: ACCOUNT, id, reason: "by_hand" })));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await returnSnooze(db, { accountId: "acct_x", id, reason: "by_hand" })).toBeNull();
  });

  it("waits while the mailbox is disconnected, and drops a conversation that no longer exists", async () => {
    const id = await mail();
    await snooze();
    await drain(db);
    await db.query("update mail_accounts set status = 'disconnected'");
    await later();
    await drain(db);
    expect((await listSnoozes(db, ACCOUNT)).waiting).toHaveLength(1);
    await db.query("update mail_accounts set status = 'active'");
    await db.query("update jobs set run_at = now() where status = 'queued'");
    await drain(db);
    expect(await mailbox(db, id)).toMatchObject({ archived: false });

    await mail({ threadId: "t2" });
    await snooze("t2");
    await drain(db);
    await db.query("delete from sandbox_messages where thread_id = 't2'");
    await later();
    await drain(db);
    expect((await listSnoozes(db, ACCOUNT)).recent.find((entry) => entry.threadId === "t2")).toMatchObject({ status: "gone" });
  });

  it("says when the mailbox would not take it back, and leaves a snooze alone that was undone", async () => {
    await mail();
    const { batchId } = await snooze();
    await drain(db);
    await requestBatchUndo(db, { accountId: ACCOUNT, batchId });
    await drain(db);
    expect((await getMailboxBatch(db, ACCOUNT, batchId))!.status).toBe("undone");
    await later();
    await drain(db);
    expect((await listSnoozes(db, ACCOUNT)).recent[0]).toMatchObject({ returnedBecause: "by_hand" });

    await snooze();
    await drain(db);
    await later();
    await drain(db, undefined, (provider) => new Proxy(provider, { get: (target, name) => (name === "unarchive" ? async () => { throw new Error("The mailbox said no"); } : (target as any)[name]?.bind?.(target) ?? (target as any)[name]) }) as MailProvider);
    expect((await listSnoozes(db, ACCOUNT)).recent[0]).toMatchObject({ status: "returned", returnFailed: true });
  });

  it("refuses times that make no sense", async () => {
    const at = (until: Date) => snoozeThreads(db, { accountId: ACCOUNT, until, threads: [{ threadId: "t1" }] });
    for (const until of [new Date(NaN), new Date(Date.now() - HOUR), new Date(Date.now() + 400 * 24 * HOUR)]) expect((await at(until)).ok).toBe(false);
    expect(await batches("Snoozed")).toHaveLength(0);
  });
});

it("the ready-made times are in the account's time zone, across clock changes", () => {
  // Saturday 27 March 2027, 22:30 in Berlin. The clocks go forward that night.
  const now = new Date("2027-03-27T21:30:00Z");
  expect(snoozeUntil("later", now, "Europe/Berlin").toISOString()).toBe("2027-03-28T00:30:00.000Z");
  expect(snoozeUntil("tomorrow", now, "Europe/Berlin").toISOString()).toBe("2027-03-28T06:00:00.000Z");
  expect(snoozeUntil("week", now, "Europe/Berlin").toISOString()).toBe("2027-03-29T06:00:00.000Z");
  expect(snoozeUntil("weekend", now, "Europe/Berlin").toISOString()).toBe("2027-04-03T07:00:00.000Z");
  expect(snoozeUntil("tomorrow", now, "Pacific/Auckland").toISOString()).toBe("2027-03-28T19:00:00.000Z");
});
