import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  deleteAccountData, exportAccountData, forgetSandboxHistory, listWatchGaps, mailDetailsFor, recordChanges, requestWatchNow, saveWatchSettings, WATCH_JOB, type Db, type MailAccount,
} from "@app/db";
import type { Rule } from "@app/core";
import { watchMailbox } from "../src/features/learning";
import { ACCOUNT, addRule, deliver, engineFor, fakePlanner, reset, setupDb } from "./harness";
import { BOX, byHand, drain, look, seen, startWatching, watch } from "./learning-helpers";

let db: Db;
beforeAll(async () => void (db = await setupDb()));
beforeEach(() => reset(db));
afterAll(() => db.close());

const LABEL = [{ type: "label" as const, params: { label: "Receipts" } }];
const receipts = (extra: Partial<Rule> = {}) => addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: LABEL, ...extra });
const SHOP = "billing@shop.test";
/** An email the rule labels, whose label the user then takes off in their own mail program. */
async function wronglyLabelled(from = SHOP, threadId?: string) {
  const id = await deliver(db, { from, subject: "Your receipt", body: "x", threadId });
  await drain(db);
  await byHand(db, id, "remove_label", "Receipts");
  return id;
}

describe("the regular look", () => {
  const account = async () => (await db.query<MailAccount>("select * from mail_accounts where id = $1", [ACCOUNT]))[0]!;
  it("does not watch until the user starts it, and then not what came before", async () => {
    await receipts();
    await wronglyLabelled();
    await look(db);
    expect(await watch(db)).toMatchObject({ enabled: false, position: null });
    expect(await db.query("select 1 from jobs where type = $1", [WATCH_JOB])).toEqual([]);
    await startWatching(db);
    await look(db);
    expect(await seen(db)).toEqual([]);
  });

  it("queues the next look exactly once, whatever runs side by side, and stops when turned off", async () => {
    await startWatching(db);
    await db.query("delete from jobs");
    const engine = engineFor(db, fakePlanner());
    const now = new Date();
    await Promise.all(Array.from({ length: 6 }, () => watchMailbox(engine, { payload: { accountId: ACCOUNT } }, now)));
    expect(await db.query("select 1 from jobs where type = $1 and status = 'queued'", [WATCH_JOB])).toHaveLength(1);
    await saveWatchSettings(db, BOX, { enabled: false, autoLearn: true });
    await db.query("delete from jobs");
    await look(db);
    expect(await db.query("select 1 from jobs")).toEqual([]);
    expect(await watch(db)).toMatchObject({ enabled: false, autoLearn: false });
    expect(await requestWatchNow(db, ACCOUNT)).toBe(false);
  });

  it("counts every change once when many looks run at the same time, or one is repeated after a crash", async () => {
    await receipts();
    await startWatching(db);
    for (let i = 0; i < 3; i++) await wronglyLabelled();
    const from = (await watch(db)).position!;
    await Promise.all(Array.from({ length: 6 }, () => look(db)));
    expect(await seen(db)).toHaveLength(3);
    expect((await watch(db)).ownChanges).toBe(3);
    const page = await mailDetailsFor(db, await account()).listChanges({ since: from });
    expect(await recordChanges(db, await account(), from, page, async () => null)).toMatchObject({ moved: false, recorded: 0 });
    expect(await seen(db)).toHaveLength(3);
  });

  it("the position only moves forward", async () => {
    await startWatching(db);
    const { position } = await watch(db);
    await recordChanges(db, await account(), position!, { changes: [], position: "0", more: false }, async () => null);
    expect((await watch(db)).position).toBe(position);
  });

  it("when the history has been thrown away, it starts again and says what was missed", async () => {
    await receipts();
    await startWatching(db);
    const id = await wronglyLabelled();
    await forgetSandboxHistory(db, ACCOUNT);
    await look(db);
    expect(await seen(db)).toEqual([]);
    expect(await listWatchGaps(db, ACCOUNT)).toMatchObject([{ fromAt: expect.any(Date), toAt: expect.any(Date) }]);
    await byHand(db, id, "archive");
    await look(db);
    expect(await seen(db)).toHaveLength(1);
    expect(await listWatchGaps(db, ACCOUNT)).toHaveLength(1);
  });

  it("a mailbox that cannot be read is noted, not lost, and goes on afterwards", async () => {
    await receipts();
    await startWatching(db);
    await wronglyLabelled();
    await db.query("update mail_accounts set provider = 'composio' where id = $1", [ACCOUNT]);
    await look(db);
    expect(await watch(db)).toMatchObject({ error: expect.stringContaining("not configured"), failingSince: expect.any(Date) });
    await db.query("update mail_accounts set provider = 'sandbox' where id = $1", [ACCOUNT]);
    await look(db);
    expect(await watch(db)).toMatchObject({ error: null, failingSince: null });
    expect(await seen(db)).toHaveLength(1);
  });

  it("positions become visible in order under concurrent changes", async () => {
    const ids = await Promise.all(Array.from({ length: 12 }, () => deliver(db, { from: SHOP, subject: "x", body: "x" })));
    await db.query("delete from jobs");
    let since = "0";
    const got: string[] = [];
    const reader = mailDetailsFor(db, await account());
    const writing = Promise.all(ids.flatMap((id) => [byHand(db, id, "add_label", "A"), byHand(db, id, "archive"), byHand(db, id, "add_label", "B")]));
    let done = false;
    void writing.then(() => (done = true));
    for (let last = false; !last; ) {
      last = done;
      const page = await reader.listChanges({ since });
      since = page.position;
      got.push(...page.changes.map((change) => change.position));
    }
    expect(got).toEqual(Array.from({ length: 36 }, (_, i) => String(i + 1)));
  });

  it("everything is in the export and gone after 'delete my data'", async () => {
    await receipts();
    await startWatching(db);
    await wronglyLabelled();
    await look(db);
    await forgetSandboxHistory(db, ACCOUNT);
    await look(db);
    const data = (await exportAccountData(db, ACCOUNT))!;
    for (const table of ["mailbox_watch", "mailbox_changes", "learning_items", "mailbox_watch_gaps", "sandbox_history_head"]) expect(data.tables[table]?.length, table).toBeGreaterThan(0);
    await deleteAccountData(db, ACCOUNT);
    for (const table of ["mailbox_watch", "mailbox_changes", "learning_items", "mailbox_watch_gaps", "sandbox_history", "sandbox_history_head", "status_label_names"]) expect(await db.query(`select 1 from ${table}`), table).toEqual([]);
  });
});
