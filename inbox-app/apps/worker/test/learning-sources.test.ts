import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  applyReplyMessage, approveAction, clearStatusLabels, createArchiveBatch, createDigest, DEFAULT_DIGEST_SETTINGS, DIGEST_JOB, requestArchiveUndo, requestBatchUndo, requestDraftFiles, requestMailboxOps, requestSaveDraft, requestSendDraft,
  requestUndo, saveStatusLabels, setColdFilter, correctColdCheck, listColdChecks, type Db,
} from "@app/db";
import type { MailProvider } from "@app/mail";
import { undoAction } from "../src/execute";
import { setColdModel } from "../src/features/cold-email";
import { sendDailyDigest } from "../src/features/digest";
import { ACCOUNT, actionsFor, addRule, decisionFor, deliver, engineFor, fakePlanner, reset, sent, setupDb } from "./harness";
import { byHand, drain, items, look, seen, startWatching, watch } from "./learning-helpers";

/**
 * The app must never learn from its own work. One test for every part of the
 * app that changes a mailbox: it does its work, the mailbox reports the
 * changes, and nothing is noted as the user's.
 */
let db: Db;
beforeAll(async () => void (db = await setupDb()));
beforeEach(async () => { await reset(db); await startWatching(db); });
afterAll(async () => { setColdModel(null); await db.close(); });

const receipts = (extra = {}) => addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }], ...extra });
const receipt = () => deliver(db, { from: "billing@shop.test", subject: "Your receipt", body: "x" });
/** Look at the history, and check that it held `own` changes, all recognised. */
async function onlyOurs(own: number) {
  const before = (await watch(db)).ownChanges;
  await look(db);
  expect(await seen(db)).toEqual([]);
  expect(await items(db)).toEqual([]);
  expect((await watch(db)).ownChanges - before).toBe(own);
}

describe("changes the app makes are recognised", () => {
  it("rule actions, of every kind that touches the mailbox", async () => {
    await receipts();
    await addRule(db, { name: "Folder", conditions: { subject: "invoice" }, actions: [{ type: "move_folder", params: { folder: "Invoices" } }] });
    await addRule(db, { name: "Junk", conditions: { subject: "casino" }, actions: [{ type: "mark_spam" }] });
    for (const subject of ["receipt", "invoice", "casino"]) await deliver(db, { from: "a@b.test", subject, body: "x" });
    await drain(db);
    await onlyOurs(5);
  });

  it("actions approved later, and ones whose attempt failed half way", async () => {
    await receipts({ trustLevel: "suggest" });
    const id = await receipt();
    await drain(db);
    for (const action of await actionsFor(db, id)) await approveAction(db, action.id);
    // The mailbox does it, but the answer is lost: the app only knows that it tried.
    let lost = 1;
    const flaky = (provider: MailProvider): MailProvider => new Proxy(provider, { get: (t: any, prop) => (prop === "archive" ? async (messageId: string) => { const done = await t.archive(messageId); if (lost-- > 0) throw new Error("timeout"); return done; } : typeof t[prop] === "function" ? t[prop].bind(t) : t[prop]) });
    await drain(db, fakePlanner(), flaky);
    await onlyOurs(2);
  });

  it("undoing them, before and after the undo is written down", async () => {
    await receipts();
    const id = await receipt();
    await drain(db);
    await onlyOurs(2);
    const actions = await actionsFor(db, id);
    // As in the middle of an undo: the mailbox has changed, the action still says "applied", the job is there.
    await requestUndo(db, actions[0].id);
    await byHand(db, id, "remove_label", "Receipts");
    await look(db);
    expect(await seen(db)).toMatchObject([{ madeBy: "unsure", counts: false }]);
    expect(await items(db)).toEqual([]);
    await db.query("delete from mailbox_changes");
    await requestUndo(db, actions[1].id);
    await drain(db);
    await onlyOurs(1);
  });

  it("changes made on the mail screens, one email or a whole conversation, and their undo", async () => {
    const id = await deliver(db, { from: "a@b.test", subject: "Hi", body: "x", threadId: "conv" });
    await deliver(db, { from: "a@b.test", subject: "Re: Hi", body: "y", threadId: "conv" });
    await drain(db);
    const batch = await requestMailboxOps(db, { accountId: ACCOUNT, ops: [{ op: "add_label", label: "Later", threadId: "conv" }, { op: "archive", threadId: "conv" }, { op: "remove_label", label: "Later", messageId: id }] });
    await drain(db);
    await onlyOurs(5);
    if (batch.ok) await requestBatchUndo(db, { accountId: ACCOUNT, batchId: batch.batchId });
    await drain(db);
    await onlyOurs(5); // undoing "remove, after add" puts one label on and takes it off again: every step is in the history
  });

  it("archiving a sender's old mail, and its undo", async () => {
    await receipt();
    await drain(db);
    const [sender] = await db.query("select id from senders");
    const batch = (await createArchiveBatch(db, ACCOUNT, [sender.id]))!;
    await drain(db);
    await onlyOurs(1);
    await requestArchiveUndo(db, ACCOUNT, batch.id);
    await drain(db);
    await onlyOurs(1);
  });

  it("status labels: put on, replaced, and all taken off again", async () => {
    const id = await deliver(db, { from: "a@b.test", subject: "Hi", body: "x", threadId: "conv" });
    await drain(db);
    const at = new Date();
    await applyReplyMessage(db, {
      accountId: ACCOUNT, threadId: "conv", messageId: id, messageAt: at, direction: "inbound", contact: { email: "a@b.test" }, subject: "Hi",
      event: { kind: "inbound_judged", at, verdict: { expectsReply: true, reason: "Asks", urgency: "normal" } },
    });
    await saveStatusLabels(db, ACCOUNT, { needsReply: "Needs reply", waiting: "Waiting", done: "Done" });
    await drain(db);
    await onlyOurs(1);
    await saveStatusLabels(db, ACCOUNT, { needsReply: "To answer", waiting: "Waiting", done: "Done" });
    await drain(db);
    await onlyOurs(2);
    await clearStatusLabels(db, ACCOUNT);
    await drain(db);
    await onlyOurs(1);
  });

  it("the digest: an email it takes out of the inbox, its undo, and sending it", async () => {
    await createDigest(db, ACCOUNT, { ...DEFAULT_DIGEST_SETTINGS, name: "Main", enabled: true, sendWhenEmpty: true });
    await addRule(db, { name: "News", conditions: { subject: "news" }, actions: [{ type: "add_to_digest" }] });
    const id = await deliver(db, { from: "news@brand.test", subject: "Weekly news", body: "x" });
    await drain(db);
    const [action] = await actionsFor(db, id);
    expect(action).toMatchObject({ status: "applied", result: { leftInbox: true } });
    await onlyOurs(1);
    await undoAction(engineFor(db, fakePlanner()), { actionId: action.id });
    await onlyOurs(1);
    const [job] = await db.query("select payload from jobs where type = $1", [DIGEST_JOB]);
    await sendDailyDigest(engineFor(db, fakePlanner()), { ...job.payload, day: new Date().toISOString().slice(0, 10) });
    expect(await sent(db)).toHaveLength(1);
    await onlyOurs(0);
  });

  it("the cold-email filter, and taking back what it did after a correction", async () => {
    setColdModel(async () => ({ cold: true, confidence: 0.95, kind: "sales", reasons: ["Sells leads"] }));
    await setColdFilter(db, ACCOUNT, { on: true, mode: "archive" });
    await deliver(db, { from: "sam@pitchly.test", subject: "Quick question", body: "x" });
    await drain(db);
    await onlyOurs(2);
    const { checks } = await listColdChecks(db, ACCOUNT);
    await correctColdCheck(db, ACCOUNT, checks[0]!.id, false);
    await drain(db);
    await onlyOurs(2);
  });

  it("drafts: saving, attaching files and sending are not changes to mail", async () => {
    const saved = await requestSaveDraft(db, { accountId: ACCOUNT, draft: { to: ["a@b.test"], subject: "Hi", body: "x" } });
    await drain(db);
    const [row] = await db.query("select draft_id from mailbox_batches where id = $1", [saved.ok ? saved.batchId : ""]);
    await db.tx((tx) => requestDraftFiles(tx, { accountId: ACCOUNT, draftId: row.draft_id, keep: [] }));
    await drain(db);
    await requestSendDraft(db, { accountId: ACCOUNT, draftId: row.draft_id });
    await drain(db);
    await onlyOurs(0);
  });
});

describe("late and out-of-order history", () => {
  it("a change that shows up long after the app made it is still the app's", async () => {
    await receipts();
    const id = await receipt();
    await drain(db);
    await db.query("update actions_log set applied_at = now() - interval '3 days'");
    await db.query("update decisions set created_at = now() - interval '3 days'");
    await onlyOurs(2);
    expect(await decisionFor(db, id)).toBeTruthy();
  });

  it("the user's change is told apart from the app's in the same look, in either order", async () => {
    await receipts();
    const id = await receipt();
    await drain(db);
    await byHand(db, id, "remove_label", "Receipts");
    await byHand(db, id, "unarchive");
    // The mailbox reports the user's changes first and the app's own last.
    await db.query("update sandbox_history set position = position + 100");
    await db.query("update sandbox_history set position = case op when 'remove_label' then 1 when 'unarchive' then 2 when 'add_label' then 3 else 4 end");
    await look(db);
    const changes = await seen(db);
    expect(changes.map((change) => [change.op, change.madeBy]).sort()).toEqual([["remove_label", "user"], ["unarchive", "user"]]);
    expect((await watch(db)).ownChanges).toBe(2);
  });

  it("an action the app is in the middle of teaches nothing", async () => {
    await receipts();
    const id = await receipt();
    await drain(db);
    await db.query("update actions_log set status = 'executing', inverse = null");
    await byHand(db, id, "remove_label", "Receipts");
    await look(db);
    expect((await seen(db)).map((change) => [change.op, change.counts])).toEqual([["remove_label", false]]);
  });
});

describe("no source is forgotten", () => {
  it("every worker file that changes mail is one that learning-match.ts knows how to recognise", () => {
    const root = fileURLToPath(new URL("../src/", import.meta.url));
    const files = (readdirSync(root, { recursive: true }) as string[]).filter((name) => name.endsWith(".ts"));
    const changes = /\.(addLabel|removeLabel|archive|unarchive|markSpam|unmarkSpam|applyInverse)\(|\b(applyMailOp|moveToFolder|applyStateInverse)\(/;
    const found = files.filter((name) => changes.test(readFileSync(root + name, "utf8"))).sort();
    // A new file here means a new source of changes. Go through rule actions or requestMailboxOps, or teach whoMade() about its
    // records and add a test above. reply-tracking.ts only ever reverses a draft it made (delete_draft).
    expect(found).toEqual(["execute.ts", "features/digest.ts", "features/mailbox.ts", "features/reply-tracking.ts", "features/senders.ts", "features/status-labels.ts"]);
  });
});
