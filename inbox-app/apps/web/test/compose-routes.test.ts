import { randomUUID } from "node:crypto";
import { createSandboxStore, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as cancelSend } from "@/app/api/mail/compose/sends/[id]/cancel/route";
import { POST as reschedule } from "@/app/api/mail/compose/sends/[id]/reschedule/route";
import { POST as resolve } from "@/app/api/mail/compose/sends/[id]/resolve/route";
import { GET as getSend } from "@/app/api/mail/compose/sends/[id]/route";
import { POST as send } from "@/app/api/mail/compose/send/route";
import { GET as start } from "@/app/api/mail/compose/start/route";
import { GET as getSettings, PUT as putSettings } from "@/app/api/mail/compose/settings/route";
import { DELETE as discard } from "@/app/api/mail/drafts/[draftId]/route";
import { POST as saveDraft } from "@/app/api/mail/drafts/route";
import { GET as getSave } from "@/app/api/mail/drafts/saves/[batchId]/route";
import { navBadges } from "@/lib/nav-badges";
import { ACCOUNT, call, jobsOfType, OTHER, OWNER, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const store = (account = ACCOUNT) => createSandboxStore(db, account);
const composer = () => `c-${randomUUID()}`;
const content = { to: ["dana@acme.test"], cc: [], subject: "Offer", body: "Hello Dana." };

/** A draft in a sandbox mailbox, as the worker would have written it. */
async function putDraft(id: string, overrides: Record<string, unknown> = {}, account = ACCOUNT) {
  await store(account).insert({
    id, threadId: `t_${id}`, kind: "draft", fromName: null, fromEmail: OWNER, toEmail: "dana@acme.test", toEmails: ["dana@acme.test"], cc: [],
    subject: "Offer", body: "Hello Dana.", labels: [], archived: false, isRead: true, starred: false, authPass: true, createdAt: new Date(), ...overrides,
  } as Parameters<ReturnType<typeof store>["insert"]>[0]);
  return id;
}
/** A received email on a conversation. */
const putInbound = (id: string, threadId: string, from = "dana@acme.test") =>
  store().insert({ id, threadId, kind: "inbound", fromName: null, fromEmail: from, toEmail: OWNER, subject: "Offer", body: "Could you send it?", labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date(Date.now() - 60_000) });

/** Stands in for the worker: writes every queued draft save to the sandbox mailbox and marks the request done. */
async function runSaves() {
  for (const batch of await db.query("select * from mailbox_batches where kind = 'save_draft' and status = 'queued' order by created_at")) {
    const input = batch.draft_input;
    const id = input.draftId ?? `sbx_${randomUUID()}`;
    if (input.draftId) await store(batch.mail_account_id).update(id, { toEmail: input.to[0], toEmails: input.to, cc: input.cc, subject: input.subject, body: input.body });
    else await putDraft(id, { threadId: input.threadId ?? `t_${id}`, toEmail: input.to[0], toEmails: input.to, cc: input.cc, subject: input.subject, body: input.body }, batch.mail_account_id);
    await db.query("update mailbox_batches set status = 'done', draft_id = $2, result = $3, draft_input = null, finished_at = now() where id = $1", [batch.id, id, JSON.stringify({ created: !input.draftId })]);
  }
}
const sendRow = async (id: string) => (await db.query("select * from mailbox_batches where id = $1", [id]))[0];
const sends = () => db.query("select * from mailbox_batches where kind = 'send_draft' order by created_at");

describe("POST /api/mail/drafts (autosave)", () => {
  it("refuses a body that is not a draft", async () => {
    for (const body of [null, {}, { ...content, composerId: "x", revision: 1 }, { ...content, composerId: composer(), revision: 0 }, { ...content, composerId: composer(), revision: 1, to: "dana@acme.test" }, { ...content, composerId: composer(), revision: 1, body: "x".repeat(200_001) }]) {
      expect((await call(saveDraft, { body })).status).toBe(400);
    }
    expect((await call(saveDraft, { raw: "not json" })).status).toBe(400);
    // Well formed, but with a recipient that is not an address: refused with the reason.
    const bad = await call(saveDraft, { body: { ...content, composerId: composer(), revision: 1, to: ["Dana Smith"] } });
    expect(bad.status).toBe(400);
    expect(bad.json).toMatchObject({ code: "invalid", error: expect.stringContaining("not an email address") });
    expect(await db.query("select 1 from mailbox_batches")).toEqual([]);
  });

  it("queues one save, creates one draft, then updates it; reports progress only to the owner", async () => {
    const composerId = composer();
    const first = await call(saveDraft, { body: { ...content, composerId, revision: 1 } });
    expect(first.status).toBe(200);
    expect(first.json).toMatchObject({ ok: true, creating: true });
    expect(await jobsOfType(db, "mailbox-save-draft")).toHaveLength(1);
    expect((await call(getSave, { params: { batchId: first.json.batchId } })).json).toMatchObject({ status: "queued", draftId: null });

    const early = await call(saveDraft, { body: { ...content, body: "More.", composerId, revision: 2 } });
    expect(early.status).toBe(409);
    expect(early.json.code).toBe("busy");

    await runSaves();
    const done = (await call(getSave, { params: { batchId: first.json.batchId } })).json;
    expect(done).toMatchObject({ status: "done", kind: "save_draft" });
    const update = await call(saveDraft, { body: { ...content, body: "More.", composerId, revision: 3 } });
    expect(update.json).toMatchObject({ ok: true, creating: false });
    await runSaves();
    expect((await store().get(done.draftId))!.body).toBe("More.");
    expect(await db.query("select 1 from sandbox_messages where kind = 'draft'")).toHaveLength(1);

    const stale = await call(saveDraft, { body: { ...content, composerId, revision: 2 } });
    expect(stale.json.code).toBe("stale");
    expect((await call(getSave, { params: { batchId: "mb_missing" } })).status).toBe(404);
    await db.query("update mailbox_batches set mail_account_id = $1 where id = $2", [OTHER, first.json.batchId]);
    expect((await call(getSave, { params: { batchId: first.json.batchId } })).status).toBe(404);
  });

  it("will not bind a composer to a draft in another account's mailbox, or to one that does not exist", async () => {
    await putDraft("their_draft", {}, OTHER);
    for (const draftId of ["their_draft", "no_such_draft"]) {
      const result = await call(saveDraft, { body: { ...content, composerId: composer(), revision: 1, draftId } });
      expect(result.status).toBe(404);
    }
    expect(await db.query("select 1 from mailbox_batches")).toEqual([]);
    expect((await store(OTHER).get("their_draft"))!.body).toBe("Hello Dana.");

    await putDraft("my_draft");
    expect((await call(saveDraft, { body: { ...content, body: "Edited.", composerId: composer(), revision: 1, draftId: "my_draft" } })).json).toMatchObject({ ok: true, creating: false });
  });
});

describe("DELETE /api/mail/drafts/[draftId]", () => {
  it("queues deleting this account's draft and refuses any other", async () => {
    await putDraft("my_draft");
    await putDraft("their_draft", {}, OTHER);
    expect((await call(discard, { method: "DELETE", params: { draftId: "their_draft" } })).status).toBe(404);
    expect((await call(discard, { method: "DELETE", params: { draftId: "nothing" } })).status).toBe(404);
    expect(await jobsOfType(db, "mailbox-delete-draft")).toEqual([]);
    const ok = await call(discard, { method: "DELETE", params: { draftId: "my_draft" } });
    expect(ok.status).toBe(200);
    expect((await jobsOfType(db, "mailbox-delete-draft")).map((job) => job.payload.accountId)).toEqual([ACCOUNT]);
    expect((await call(getSave, { params: { batchId: ok.json.batchId } })).json).toMatchObject({ kind: "delete_draft", status: "queued" });
  });

  it("refuses while the draft is about to be sent", async () => {
    await putDraft("my_draft");
    expect((await call(send, { body: { ...content, draftId: "my_draft" } })).status).toBe(200);
    const refused = await call(discard, { method: "DELETE", params: { draftId: "my_draft" } });
    expect(refused.status).toBe(409);
    expect(refused.json.error).toContain("Cancel the send first");
  });
});

describe("POST /api/mail/compose/send", () => {
  it("refuses a body that is not an email, and a draft that is not in this mailbox", async () => {
    await putDraft("my_draft");
    for (const body of [null, {}, { ...content }, { ...content, draftId: "my_draft", sendAt: "tomorrow" }, { ...content, draftId: "my_draft", acknowledged: "all" }]) expect((await call(send, { body })).status).toBe(400);
    await putDraft("their_draft", {}, OTHER);
    for (const draftId of ["their_draft", "nothing"]) {
      const result = await call(send, { body: { ...content, draftId } });
      expect(result.status).toBe(404);
      expect(result.json.code).toBe("not_found");
    }
    expect(await sends()).toEqual([]);
  });

  it("queues the send after the account's undo time, and only once", async () => {
    await putDraft("my_draft");
    const before = Date.now();
    const result = await call(send, { body: { ...content, draftId: "my_draft" } });
    expect(result.status).toBe(200);
    expect(result.json).toMatchObject({ ok: true, undoSeconds: 10, scheduled: false });
    const wait = Date.parse(result.json.sendAfter) - before;
    expect(wait).toBeGreaterThan(9_000);
    expect(wait).toBeLessThan(12_000);
    const [job] = await jobsOfType(db, "mailbox-send-draft");
    expect(job.payload).toEqual({ accountId: ACCOUNT, sendId: result.json.sendId });
    expect((await call(getSend, { params: { id: result.json.sendId } })).json.send).toMatchObject({ status: "queued", draftId: "my_draft" });

    const again = await call(send, { body: { ...content, draftId: "my_draft" } });
    expect(again.status).toBe(409);
    expect(await sends()).toHaveLength(1);
    expect((await db.query("select to_addresses, subject, mode from compose_sends"))[0]).toEqual({ to_addresses: ["dana@acme.test"], subject: "Offer", mode: "now" });
  });

  it("sends at once when the undo time is 0", async () => {
    expect((await call(putSettings, { method: "PUT", body: { undoSeconds: 0 } })).status).toBe(200);
    await putDraft("my_draft");
    const result = await call(send, { body: { ...content, draftId: "my_draft" } });
    expect(result.json).toMatchObject({ sendAfter: null, undoSeconds: 0 });
    expect((await sendRow(result.json.sendId)).send_after).toBeNull();
  });

  it("does not send when the saved draft differs from what the person sees, or is still being saved", async () => {
    await putDraft("my_draft");
    for (const shown of [{ ...content, body: "Hello Dana. PS: one more thing." }, { ...content, to: ["dana@acme.test", "extra@acme.test"] }, { ...content, cc: ["boss@acme.test"] }, { ...content, subject: "Another subject" }]) {
      const result = await call(send, { body: { ...shown, draftId: "my_draft" } });
      expect(result.status).toBe(409);
      expect(result.json.code).toBe("changed");
    }
    const composerId = composer();
    expect((await call(saveDraft, { body: { ...content, body: "Newer.", composerId, revision: 1, draftId: "my_draft" } })).status).toBe(200);
    const saving = await call(send, { body: { ...content, draftId: "my_draft" } });
    expect(saving.json.code).toBe("saving");
    expect(await sends()).toEqual([]);
  });

  it("holds back an email that trips a check until the check is acknowledged", async () => {
    await putDraft("d1", { subject: "", body: "The report is attached." });
    const shown = { to: ["dana@acme.test"], cc: [], subject: "", body: "The report is attached.", draftId: "d1" };
    const held = await call(send, { body: shown });
    expect(held.status).toBe(409);
    expect(held.json.code).toBe("checks");
    expect(held.json.checks.map((check: { code: string }) => check.code)).toEqual(["empty_subject", "mentions_attachment"]);
    const partly = await call(send, { body: { ...shown, acknowledged: ["empty_subject"] } });
    expect(partly.json.checks.map((check: { code: string }) => check.code)).toEqual(["mentions_attachment"]);
    expect(await sends()).toEqual([]);
    expect((await call(send, { body: { ...shown, acknowledged: ["empty_subject", "mentions_attachment"] } })).status).toBe(200);
  });

  it("works out 'new to this conversation' from the mailbox, not from the request", async () => {
    await putInbound("m1", "conv");
    await putDraft("reply", { threadId: "conv", inReplyTo: "m1", toEmail: "dana@acme.test", toEmails: ["dana@acme.test", "stranger@elsewhere.test"], body: "Looping in a colleague." });
    const shown = { to: ["dana@acme.test", "stranger@elsewhere.test"], cc: [], subject: "Offer", body: "Looping in a colleague.", draftId: "reply" };
    const held = await call(send, { body: shown });
    expect(held.json.checks).toMatchObject([{ code: "outside_thread", detail: expect.stringContaining("stranger@elsewhere.test") }]);
    expect((await call(send, { body: { ...shown, acknowledged: ["outside_thread"] } })).status).toBe(200);

    // A reply to people already on the conversation needs nothing.
    await putDraft("reply2", { threadId: "conv", inReplyTo: "m1" });
    expect((await call(send, { body: { ...content, draftId: "reply2" } })).status).toBe(200);
  });

  it("schedules with sendAt, up to 24 hours ahead", async () => {
    await putDraft("my_draft");
    const at = (ms: number) => new Date(Date.now() + ms).toISOString();
    for (const sendAt of [at(-60_000), at(25 * 3_600_000)]) expect((await call(send, { body: { ...content, draftId: "my_draft", sendAt } })).status).toBe(400);
    const when = at(3 * 3_600_000);
    const result = await call(send, { body: { ...content, draftId: "my_draft", sendAt: when } });
    expect(result.json).toMatchObject({ ok: true, scheduled: true, sendAfter: when });
    expect((await db.query("select mode from compose_sends"))[0].mode).toBe("later");
  });
});

describe("a send in the outbox", () => {
  async function queued(draftId = "my_draft", sendAt?: string) {
    await putDraft(draftId);
    return (await call(send, { body: { ...content, draftId, sendAt } })).json.sendId as string;
  }
  const handOver = (id: string) => db.query("update mailbox_batches set mail_account_id = $1 where id = $2", [OTHER, id]);

  it("cancel stops a waiting send, once, and only its owner's", async () => {
    const id = await queued();
    expect((await call(cancelSend, { method: "POST", params: { id: "ms_missing" } })).status).toBe(404);
    const ok = await call(cancelSend, { method: "POST", params: { id } });
    expect(ok.json).toMatchObject({ ok: true, send: { status: "cancelled" } });
    const twice = await call(cancelSend, { method: "POST", params: { id } });
    expect(twice.status).toBe(409);

    const theirs = await queued("d2");
    await handOver(theirs);
    expect((await call(cancelSend, { method: "POST", params: { id: theirs } })).status).toBe(404);
    expect((await call(getSend, { params: { id: theirs } })).status).toBe(404);
    expect((await sendRow(theirs)).status).toBe("queued");
  });

  it("cancel is too late once sending has started", async () => {
    const id = await queued();
    await db.query("update mailbox_batches set status = 'sending' where id = $1", [id]);
    const late = await call(cancelSend, { method: "POST", params: { id } });
    expect(late.status).toBe(409);
    expect(late.json.error).toContain("Too late");
    expect((await sendRow(id)).status).toBe("sending");
  });

  it("reschedule moves a waiting send; bad times and other accounts' sends are refused", async () => {
    const id = await queued("my_draft", new Date(Date.now() + 3_600_000).toISOString());
    for (const body of [null, {}, { sendAt: "soon" }, { sendAt: new Date(Date.now() - 5_000).toISOString() }, { sendAt: new Date(Date.now() + 30 * 3_600_000).toISOString() }]) {
      expect((await call(reschedule, { params: { id }, body: body ?? undefined, raw: body === null ? "null" : undefined })).status).toBe(400);
    }
    const when = new Date(Date.now() + 2 * 3_600_000).toISOString();
    const moved = await call(reschedule, { params: { id }, body: { sendAt: when } });
    expect(moved.json).toMatchObject({ ok: true, sendAfter: when });
    expect((await sends()).map((row) => row.status).sort()).toEqual(["cancelled", "queued"]);
    expect((await call(reschedule, { params: { id }, body: { sendAt: when } })).status).toBe(409);

    await handOver(moved.json.sendId);
    expect((await call(reschedule, { params: { id: moved.json.sendId }, body: { sendAt: when } })).status).toBe(404);
  });

  it("resolve answers for an interrupted send once; 'send it' queues exactly one more", async () => {
    const id = await queued();
    expect((await call(resolve, { params: { id }, body: { outcome: "whatever" } })).status).toBe(400);
    expect((await call(resolve, { params: { id }, body: { outcome: "sent" } })).status).toBe(409); // it is only waiting, not unknown
    await db.query("update mailbox_batches set status = 'unknown', finished_at = now() where id = $1", [id]);
    expect((await navBadges(ACCOUNT, db)).outbox).toEqual({ count: 1, label: "sent emails to check", tone: "warn" });
    expect((await navBadges(OTHER, db)).outbox?.count).toBe(0);
    // While it is unanswered, the composer cannot send that draft again.
    expect((await call(send, { body: { ...content, draftId: "my_draft" } })).json.code).toBe("unsettled");

    const first = await call(resolve, { params: { id }, body: { outcome: "not_sent_resend" } });
    expect(first.status).toBe(200);
    expect(first.json).toMatchObject({ ok: true, resolution: "not_sent_resend", resentAs: expect.any(String) });
    const second = await call(resolve, { params: { id }, body: { outcome: "not_sent_resend" } });
    expect(second.status).toBe(409);
    expect(await jobsOfType(db, "mailbox-send-draft")).toHaveLength(2); // the original and the one resend
    expect((await navBadges(ACCOUNT, db)).outbox?.count).toBe(0);
  });

  it("resolve refuses another account's send", async () => {
    const id = await queued();
    await db.query("update mailbox_batches set status = 'unknown', mail_account_id = $2 where id = $1", [id, OTHER]);
    expect((await call(resolve, { params: { id }, body: { outcome: "not_sent_resend" } })).status).toBe(404);
    expect(await jobsOfType(db, "mailbox-send-draft")).toHaveLength(1);
  });
});

describe("/api/mail/compose/settings", () => {
  it("keeps an undo time from 0 to 30 seconds", async () => {
    expect((await call(getSettings)).json.settings).toEqual({ undoSeconds: 10 });
    for (const body of [null, {}, { undoSeconds: -1 }, { undoSeconds: 31 }, { undoSeconds: 2.5 }, { undoSeconds: "5" }]) expect((await call(putSettings, { method: "PUT", body: body ?? undefined, raw: body === null ? "x" : undefined })).status).toBe(400);
    expect((await call(putSettings, { method: "PUT", body: { undoSeconds: 30 } })).json).toMatchObject({ ok: true, settings: { undoSeconds: 30 } });
    expect((await call(getSettings)).json.settings).toEqual({ undoSeconds: 30 });
    expect(await db.query("select mail_account_id from compose_settings")).toEqual([{ mail_account_id: ACCOUNT }]);
  });
});

describe("GET /api/mail/compose/start (answering inside the conversation)", () => {
  const ask = (query: string, as?: "other" | "nobody") => call(start, { url: `/api/mail/compose/start?${query}`, ...(as ? { as } : {}) });

  it("starts a reply, a forward and a draft, and changes nothing", async () => {
    await putInbound("in1", "t1");
    await putDraft("d1", { threadId: "t1", body: "Half written" });
    const reply = await ask("reply=in1");
    expect(reply.status).toBe(200);
    expect(reply.json.initial.to).toEqual(["dana@acme.test"]);
    expect((await ask("forward=in1")).json.initial.to).toEqual([]);
    expect((await ask("draft=d1")).json.initial).toMatchObject({ body: "Half written" });
    expect(await db.query("select id from mailbox_batches")).toEqual([]);
  });

  it("refuses an unclear request, somebody else's email and a stranger", async () => {
    await putInbound("in1", "t1");
    expect((await ask("")).status).toBe(400);
    expect((await ask("reply=in1&forward=in1")).status).toBe(400);
    expect((await ask("reply=in1", "other")).status).toBe(409);
    expect((await ask("reply=in1", "nobody")).status).toBe(401);
  });
});
