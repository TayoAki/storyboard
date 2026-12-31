import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createSandboxStore, exportAccountData, listAiDrafts, purgeKeptDrafts, requestDraftRemoval, requestDraftScan, requestSendDraft, restoreDraft, runUntilEmpty, saveDraftCleanup, type Db,
} from "@app/db";
import type { MailProvider } from "@app/mail";
import { tick } from "../src/features/notify";
import { ACCOUNT, addRule, deliver, engineFor, fakePlanner, handlersFor, reset, sent, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const BODY = "Hi Dana,\n\nHere is the quote.\n";
const engine = (wrap?: (provider: MailProvider) => MailProvider) => engineFor(db, fakePlanner({ draftReply: async () => ({ body: BODY }) }), wrap);
const drain = (wrap?: (provider: MailProvider) => MailProvider) => runUntilEmpty(db, handlersFor(engine(wrap)), { backoffSeconds: 0 });
const drafts = () => db.query("select * from sandbox_messages where kind = 'draft' order by created_at");
const store = () => createSandboxStore(db, ACCOUNT);

/** Drafts written by a rule, `days` old. */
async function written(count = 1, days = 20) {
  await addRule(db, { name: "Draft", conditions: { from: "dana@acme.test" }, actions: [{ type: "draft_reply" }] });
  for (let n = 0; n < count; n++) await deliver(db, { from: "dana@acme.test", subject: `Quote ${n}`, body: "Can you send a quote?" });
  await drain();
  await db.query("update actions_log set applied_at = now() - make_interval(days => $1)", [days]);
  return drafts();
}
async function look() {
  await requestDraftScan(db, ACCOUNT);
  await drain();
  return listAiDrafts(db, ACCOUNT);
}

describe("finding old drafts", () => {
  it("lists only unsent drafts the app wrote that are old enough, and deletes nothing by looking", async () => {
    const made = await written(2);
    await db.query("update actions_log set applied_at = now() where result->>'draftId' = $1", [made[1].id]);
    await store().insert({ ...(await store().get(made[0].id))!, id: "mine", body: "My own draft", createdAt: new Date("2020-01-01") });
    const found = await look();
    expect(found).toMatchObject([{ draftId: made[0].id, status: "old", source: "rule", to: "dana@acme.test", keptBody: null }]);
    expect(await drafts()).toHaveLength(3);
  });

  it("a draft that was sent or thrown away is not listed", async () => {
    const made = await written(2);
    await requestSendDraft(db, { accountId: ACCOUNT, draftId: made[0].id });
    await store().remove(made[1].id);
    expect(await look()).toEqual([]);
  });
});

describe("deleting", () => {
  it("never deletes a draft the user changed: not when listed, and not when it changed after listing", async () => {
    const made = await written(3);
    await store().update(made[0].id, { body: `${BODY}PS: call me.` });
    await store().update(made[1].id, { cc: ["boss@acme.test"] });
    const listed = await look();
    expect(listed.map((draft) => draft.status).sort()).toEqual(["edited", "edited", "old"]);
    // Asking for everything takes only the untouched one, which is then changed before the worker gets there.
    expect(await requestDraftRemoval(db, ACCOUNT, listed.map((draft) => draft.id))).toBe(1);
    await store().update(made[2].id, { body: "Hi Dana,\n\nHere is the quote!" });
    await drain();
    expect(await drafts()).toHaveLength(3);
    const after = await listAiDrafts(db, ACCOUNT);
    expect(after.map((draft) => draft.status)).toEqual(["edited", "edited", "edited"]);
    expect(after.map((draft) => draft.note)).toContain("The text is no longer what the app wrote");
  });

  it("keeps the text for 30 days, puts it back as a new draft once, and sends nothing", async () => {
    const [draft] = await written();
    const [listed] = await look();
    await requestDraftRemoval(db, ACCOUNT, [listed!.id]);
    await drain();
    expect(await drafts()).toHaveLength(0);
    const [gone] = await listAiDrafts(db, ACCOUNT);
    expect(gone).toMatchObject({ status: "deleted", deletedBy: "user", keptBody: BODY });
    expect(Math.round((gone!.keptUntil!.getTime() - Date.now()) / 86_400_000)).toBe(30);

    expect(await restoreDraft(db, ACCOUNT, gone!.id)).toEqual({ ok: true });
    expect(await restoreDraft(db, ACCOUNT, gone!.id)).toMatchObject({ ok: false });
    await drain();
    const [back] = await drafts();
    expect(back).toMatchObject({ body: BODY, thread_id: draft.thread_id, to_email: "dana@acme.test", in_reply_to: draft.in_reply_to });
    expect(back.id).not.toBe(draft.id);
    expect(await sent(db)).toHaveLength(0);
    // The new one is the user's, so it is never offered for deletion.
    expect((await look()).map((entry) => entry.status)).toEqual(["deleted"]);

    await db.query("update ai_drafts set kept_until = now() - interval '1 second'");
    await purgeKeptDrafts(db, ACCOUNT);
    expect((await db.query("select kept_body, kept_to from ai_drafts"))[0]).toEqual({ kept_body: null, kept_to: null });
    expect(await listAiDrafts(db, ACCOUNT)).toEqual([]);
    expect(await restoreDraft(db, ACCOUNT, gone!.id)).toMatchObject({ ok: false });
  });

  it("leaves a draft that is about to be sent", async () => {
    const [draft] = await written();
    const [listed] = await look();
    await requestSendDraft(db, { accountId: ACCOUNT, draftId: draft.id, sendAfter: new Date(Date.now() + 3_600_000) });
    await requestDraftRemoval(db, ACCOUNT, [listed!.id]);
    await drain();
    expect(await drafts()).toHaveLength(1);
    expect((await listAiDrafts(db, ACCOUNT))[0]).toMatchObject({ status: "failed", note: "It is about to be sent, so it was left alone." });
  });

  it("a deletion whose answer was lost is settled as deleted, with the text kept", async () => {
    await written();
    const [listed] = await look();
    await requestDraftRemoval(db, ACCOUNT, [listed!.id]);
    let lost = true;
    await drain((provider) => new Proxy(provider, {
      get: (target, prop) => prop === "deleteDraft" && lost ? async (id: string) => { await target.deleteDraft(id); lost = false; throw new Error("connection lost"); } : (target as any)[prop].bind(target),
    }));
    expect((await listAiDrafts(db, ACCOUNT))[0]).toMatchObject({ status: "deleted", keptBody: BODY });
  });

  it("cannot reach another mailbox's drafts", async () => {
    await written();
    const [listed] = await look();
    expect(await requestDraftRemoval(db, "acct_other", [listed!.id])).toBe(0);
    expect(await restoreDraft(db, "acct_other", listed!.id)).toMatchObject({ ok: false });
  });
});

describe("on a schedule", () => {
  it("is off by default; when on, deletes untouched old drafts once a day and leaves edited ones", async () => {
    const made = await written(2);
    await store().update(made[0].id, { body: "Mine now" });
    await tick(engine(), { accountId: ACCOUNT });
    await drain();
    expect(await drafts()).toHaveLength(2);

    await saveDraftCleanup(db, ACCOUNT, { enabled: true, days: 14 });
    await tick(engine(), { accountId: ACCOUNT });
    await tick(engine(), { accountId: ACCOUNT });
    await drain();
    expect((await drafts()).map((draft) => draft.id)).toEqual([made[0].id]);
    expect((await listAiDrafts(db, ACCOUNT)).find((draft) => draft.status === "deleted")).toMatchObject({ deletedBy: "schedule" });
    expect(await db.query("select 1 from jobs where type = 'draft-scan'")).toHaveLength(1);
    expect((await exportAccountData(db, ACCOUNT))!.tables.ai_drafts).toHaveLength(2);
  });
});
