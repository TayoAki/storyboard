import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createArchiveBatch, insightRange, listArchiveBatches, listSenders, mailPerDay, noteMailChanges, notingMailState, oldestMailDay, requestArchiveUndo, runUntilEmpty, senderVolumes, topMail, type Db } from "@app/db";
import { ACCOUNT, addRule, deliver, engineFor, fakePlanner, handlersFor, mailbox, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const NEWS = "news@brand.test";
const drain = () => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner(), (provider) => notingMailState(provider, db, ACCOUNT))), { backoffSeconds: 0 });
const idOf = async (email: string) => (await listSenders(db, ACCOUNT)).find((sender) => sender.email === email)!.id;
const volume = async () => (await senderVolumes(db, ACCOUNT))[await idOf(NEWS)]!;

async function three() {
  await addRule(db, { name: "Promos", conditions: { subject: "sale" }, actions: [{ type: "archive" }] });
  const ids = [await deliver(db, { from: NEWS, subject: "Spring sale", body: "x" }), await deliver(db, { from: NEWS, subject: "Hello", body: "x" }), await deliver(db, { from: "ann@x.test", subject: "Lunch", body: "x" })];
  await drain();
  return ids;
}

describe("the state of counted mail", () => {
  it("follows what rules and the mailbox itself do", async () => {
    const ids = await three();
    expect(await volume()).toEqual({ emails: 2, read: 0, readKnown: 2, inbox: 1, unread: 2 });
    await noteMailChanges(db, ACCOUNT, { changes: [{ op: "archive", messageId: ids[1]! }], reads: [{ messageId: ids[0]!, read: true }] } as never);
    expect(await volume()).toEqual({ emails: 2, read: 1, readKnown: 2, inbox: 0, unread: 1 });
    await noteMailChanges(db, "acct_other", { changes: [], reads: [{ messageId: ids[1]!, read: true }] } as never);
    expect((await volume()).read).toBe(1);
  });

  it("leaves out senders who wrote nothing in the period", async () => {
    await three();
    await db.query("update sender_messages set received_at = now() - interval '40 days' where sender_id = $1", [await idOf(NEWS)]);
    expect(Object.keys(await senderVolumes(db, ACCOUNT, 30))).toEqual([await idOf("ann@x.test")]);
  });
});

describe("marking a sender's mail as read", () => {
  it("keeps it where it is, and one undo makes it unread again", async () => {
    const ids = await three();
    const batch = (await createArchiveBatch(db, ACCOUNT, [await idOf(NEWS)], { action: "mark_read", name: "Newsletters" }))!;
    await drain();
    expect((await listArchiveBatches(db, ACCOUNT))[0]).toMatchObject({ action: "mark_read", status: "done", archived: 2, failed: 0 });
    expect((await listArchiveBatches(db, ACCOUNT))[0]!.label).toContain("Newsletters");
    expect(await mailbox(db, ids[1]!)).toMatchObject({ isRead: true, archived: false });
    expect(await volume()).toMatchObject({ read: 2, unread: 0, inbox: 1 });
    expect(await requestArchiveUndo(db, ACCOUNT, batch.id)).toBe(true);
    await drain();
    expect(await mailbox(db, ids[1]!)).toMatchObject({ isRead: false, archived: false });
    expect(await volume()).toMatchObject({ read: 0, unread: 2 });
  });
});

describe("mail in numbers, without the reports", () => {
  it("counts days, senders and domains, and says that recipients are not known", async () => {
    await three();
    const range = insightRange(ACCOUNT, 7, "UTC");
    const days = await mailPerDay(db, range, false);
    expect(days).toHaveLength(7);
    expect(days.at(-1)).toMatchObject({ received: 3, read: 0, archived: 1, sent: 0 });
    const top = await topMail(db, range, false);
    expect(top.senders.map((row) => [row.address, row.count])).toEqual([[NEWS, 2], ["ann@x.test", 1]]);
    expect(top.domains[0]).toMatchObject({ address: "brand.test", count: 2 });
    expect(top.recipients).toBeNull();
    expect(await oldestMailDay(db, ACCOUNT, "UTC")).toBe(range.days.at(-1));
    expect(await topMail(db, insightRange("acct_other", 7, "UTC"), false)).toMatchObject({ senders: [], domains: [] });
  });
});
