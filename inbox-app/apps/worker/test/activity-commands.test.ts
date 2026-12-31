import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  bulkDecide, getDecisionDetail, listFailures, resolveOutbound, retryFailedAction, retryOwnedDeadJob, runUntilEmpty, undoAllForDecision, type Db,
} from "@app/db";
import type { MailProvider } from "@app/mail";
import { ACCOUNT, actionsFor, addRule, decisionFor, deliver, engineFor, fakePlanner, handlersFor, mailbox, reset, sent, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
afterAll(() => db.close());

const OTHER = "acct_other";
beforeEach(async () => {
  await reset(db);
  await db.query("insert into users (id, email) values ('user_other', 'other@elsewhere.test')");
  await db.query("insert into mail_accounts (id, user_id, provider, email) values ($1, 'user_other', 'sandbox', 'other@elsewhere.test')", [OTHER]);
});

const drain = (planner = fakePlanner(), wrap?: (p: MailProvider) => MailProvider) =>
  runUntilEmpty(db, handlersFor(engineFor(db, planner, wrap)), { backoffSeconds: 0 });

const failing = (method: string, message = "provider down") => (provider: MailProvider): MailProvider =>
  new Proxy(provider, { get: (t, prop) => (prop === method ? async () => { throw new Error(message); } : (t as any)[prop].bind(t)) });

const leadBody = (email: string) => `New lead\nName: Dana Reyes\nEmail: ${email}\nCompany: Acme`;
const leadRule = () =>
  addRule(db, {
    name: "Website leads", kind: "lead_source", trustLevel: "auto_all", actions: [{ type: "label", params: { label: "Lead" } }],
    leadSource: { trustedSenders: ["notifications@forms.example"], template: { subject: "Thanks, {{first_name}}", body: "Hi {{first_name}}, thanks for getting in touch." }, dailyCap: 20 },
  });

/** A lead email held for approval (the trusted sender failed authentication). Returns the waiting send action. */
async function heldLead(email: string) {
  const id = await deliver(db, { from: "notifications@forms.example", subject: `Lead ${email}`, body: leadBody(email), authPass: false });
  await drain();
  const send = (await actionsFor(db, id)).find((a) => a.type === "send_lead_email");
  expect(send).toMatchObject({ status: "awaiting_approval" });
  return { messageId: id, actionId: send.id as string };
}

/** An action that belongs to another account, waiting for approval. */
async function foreignAction() {
  await db.query(
    `insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status)
     values ('dx', $1, 'mx', 'mx', 'a@b.test', 'Not yours', 'seeded', 'awaiting_approval')`,
    [OTHER],
  );
  await db.query("insert into actions_log (id, decision_id, position, type, tier, params, status, policy_reason) values ('ax', 'dx', 0, 'archive', 1, '{}', 'awaiting_approval', 'seeded')");
  return "ax";
}

const statusOf = async (actionId: string) => (await db.query("select status from actions_log where id = $1", [actionId]))[0]?.status;
const events = (actionId: string) => db.query("select kind, actor, detail from action_events where action_id = $1 order by id", [actionId]);

describe("bulk approve and reject", () => {
  it("approves and rejects several items in one call, with a result for each", async () => {
    await leadRule();
    const one = await heldLead("one@acme.test");
    const two = await heldLead("two@acme.test");
    const three = await heldLead("three@acme.test");

    const results = await bulkDecide(db, ACCOUNT, [
      { id: one.actionId, decision: "approve" },
      { id: two.actionId, decision: "reject" },
      { id: three.actionId, decision: "approve", edited: { body: "Edited by hand." } },
    ]);
    expect(results).toEqual([
      { id: one.actionId, ok: true, outcome: "approved" },
      { id: two.actionId, ok: true, outcome: "rejected" },
      { id: three.actionId, ok: true, outcome: "approved" },
    ]);
    await drain();

    const outbox = await sent(db);
    expect(outbox.map((m) => m.to_email).sort()).toEqual(["one@acme.test", "three@acme.test"]);
    expect(outbox.find((m) => m.to_email === "three@acme.test").body).toBe("Edited by hand.");
    expect(await statusOf(two.actionId)).toBe("rejected");
    expect(await events(three.actionId)).toEqual([{ kind: "approved", actor: "me@mycompany.com", detail: { edited: ["body"] } }]);
    expect(await events(two.actionId)).toMatchObject([{ kind: "rejected" }]);
  });

  it("never lets an edit change the recipient", async () => {
    await leadRule();
    const lead = await heldLead("real@acme.test");
    const sneaky = { body: "Hello", to: "attacker@evil.test" } as { body: string };
    expect((await bulkDecide(db, ACCOUNT, [{ id: lead.actionId, decision: "approve", edited: sneaky }]))[0]).toMatchObject({ ok: true });
    await drain();
    expect((await sent(db)).map((m) => [m.to_email, m.body])).toEqual([["real@acme.test", "Hello"]]);
  });

  it("does nothing to another account's items and still handles the rest (partial failure)", async () => {
    await leadRule();
    const mine = await heldLead("mine@acme.test");
    const theirs = await foreignAction();

    const results = await bulkDecide(db, ACCOUNT, [
      { id: theirs, decision: "approve" },
      { id: "does-not-exist", decision: "reject" },
      { id: mine.actionId, decision: "approve" },
    ]);
    expect(results.map((r) => [r.id, r.ok, r.outcome])).toEqual([
      [theirs, false, "not_found"],
      ["does-not-exist", false, "not_found"],
      [mine.actionId, true, "approved"],
    ]);
    expect(await statusOf(theirs)).toBe("awaiting_approval");
    expect(await db.query("select 1 from jobs where key = 'exec:ax'")).toHaveLength(0);
    expect(await db.query("select 1 from action_events where action_id = 'ax'")).toHaveLength(0);
    await drain();
    expect((await sent(db)).map((m) => m.to_email)).toEqual(["mine@acme.test"]);
  });

  it("is safe to send twice: the email goes out once and the repeat reports success", async () => {
    await leadRule();
    const lead = await heldLead("once@acme.test");
    const request = [{ id: lead.actionId, decision: "approve" as const }, { id: lead.actionId, decision: "approve" as const }];

    expect(await bulkDecide(db, ACCOUNT, request)).toEqual([{ id: lead.actionId, ok: true, outcome: "approved" }]);
    expect((await bulkDecide(db, ACCOUNT, request))[0]).toMatchObject({ ok: true, outcome: "already_approved" });
    await drain();
    expect((await bulkDecide(db, ACCOUNT, request))[0]).toMatchObject({ ok: true, outcome: "already_approved" });
    await drain();

    expect(await sent(db)).toHaveLength(1);
    expect(await db.query("select 1 from jobs where type = 'execute-action'")).toHaveLength(1);
    expect(await events(lead.actionId)).toHaveLength(1);
  });

  it("reports a conflict when the item was already decided the other way", async () => {
    await leadRule();
    const lead = await heldLead("conflict@acme.test");
    await bulkDecide(db, ACCOUNT, [{ id: lead.actionId, decision: "reject" }]);
    expect((await bulkDecide(db, ACCOUNT, [{ id: lead.actionId, decision: "reject" }]))[0]).toMatchObject({ ok: true, outcome: "already_rejected" });
    const [again] = await bulkDecide(db, ACCOUNT, [{ id: lead.actionId, decision: "approve" }]);
    expect(again).toMatchObject({ ok: false, outcome: "not_waiting" });
    await drain();
    expect(await sent(db)).toHaveLength(0);
  });
});

describe("undo everything for one email", () => {
  it("undoes each reversible action and explains what it left alone", async () => {
    await addRule(db, {
      name: "Receipts", conditions: { subject: "receipt" }, trustLevel: "auto_all",
      actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }, { type: "forward", params: { to: "books@mycompany.com" } }],
    });
    const id = await deliver(db, { from: "billing@shop.test", subject: "Your receipt", body: "Thanks" });
    await drain();
    expect(await mailbox(db, id)).toMatchObject({ labels: ["Receipts"], archived: true });
    expect(await sent(db)).toHaveLength(1);
    const decision = await decisionFor(db, id);

    const result = await undoAllForDecision(db, ACCOUNT, decision.id);
    expect(result!.requested.map((a) => a.type)).toEqual(["label", "archive"]);
    expect(result!.notUndone).toMatchObject([{ type: "forward", reason: "It was already sent. An email cannot be unsent." }]);

    // Asking again before the worker runs queues nothing new.
    const repeat = await undoAllForDecision(db, ACCOUNT, decision.id);
    expect(repeat!.requested).toHaveLength(2);
    expect(await db.query("select 1 from jobs where type = 'undo-action'")).toHaveLength(2);

    await drain();
    expect(await mailbox(db, id)).toMatchObject({ labels: [], archived: false });
    expect((await actionsFor(db, id)).map((a) => a.status)).toEqual(["undone", "undone", "applied"]);

    const after = await undoAllForDecision(db, ACCOUNT, decision.id);
    expect(after).toMatchObject({ requested: [], alreadyUndone: 2 });
    expect(after!.notUndone).toHaveLength(1);

    const detail = await getDecisionDetail(db, ACCOUNT, decision.id);
    expect(detail!.events.map((e) => e.kind)).toEqual(["undo_requested", "undo_requested"]);
    expect(detail!.jobs.map((j) => j.purpose).sort()).toEqual(["message", "undo", "undo"]);
  });

  it("refuses another account's email and reports actions that have not run", async () => {
    await leadRule();
    const lead = await heldLead("wait@acme.test");
    const decision = await decisionFor(db, lead.messageId);
    expect(await undoAllForDecision(db, OTHER, decision.id)).toBeNull();
    expect(await db.query("select 1 from jobs where type = 'undo-action'")).toHaveLength(0);

    const result = await undoAllForDecision(db, ACCOUNT, decision.id);
    expect(result!.requested.map((a) => a.type)).toEqual(["label"]);
    expect(result!.notUndone).toMatchObject([{ type: "send_lead_email", reason: expect.stringContaining("waiting for your approval") }]);
  });

  it("points to Failures when an earlier undo ran out of tries", async () => {
    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });
    const id = await deliver(db, { from: "billing@shop.test", subject: "Receipt", body: "x" });
    await drain();
    const decision = await decisionFor(db, id);
    await undoAllForDecision(db, ACCOUNT, decision.id);
    await drain(fakePlanner(), failing("applyInverse", "mailbox unreachable"));
    expect((await db.query("select status from jobs where type = 'undo-action'"))[0].status).toBe("dead");

    const result = await undoAllForDecision(db, ACCOUNT, decision.id);
    expect(result!.requested).toEqual([]);
    expect(result!.notUndone[0]!.reason).toContain("Failures");

    // Retrying the dead job from Failures finishes the undo.
    const failures = await listFailures(db, ACCOUNT);
    expect(failures.jobs).toMatchObject([{ type: "undo-action", error: "mailbox unreachable", attempts: 5, subject: "Receipt" }]);
    expect(await retryOwnedDeadJob(db, OTHER, failures.jobs[0]!.id)).toMatchObject({ ok: false, code: "not_found" });
    expect(await retryOwnedDeadJob(db, ACCOUNT, failures.jobs[0]!.id)).toEqual({ ok: true });
    await drain();
    expect(await mailbox(db, id)).toMatchObject({ archived: false });
    expect((await listFailures(db, ACCOUNT)).jobs).toEqual([]);
  });
});

describe("failed reversible actions", () => {
  it("retries a failed action and finishes it", async () => {
    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });
    const id = await deliver(db, { from: "billing@shop.test", subject: "Receipt", body: "x" });
    await drain(fakePlanner(), failing("archive"));
    const [action] = await actionsFor(db, id);
    expect(action).toMatchObject({ status: "failed" });
    expect((await listFailures(db, ACCOUNT)).actions).toMatchObject([{ id: action.id, status: "failed", error: "provider down", attempts: 5 }]);

    expect(await retryFailedAction(db, OTHER, action.id)).toMatchObject({ ok: false, code: "not_found" });
    expect(await retryFailedAction(db, ACCOUNT, action.id)).toEqual({ ok: true });
    expect(await retryFailedAction(db, ACCOUNT, action.id)).toMatchObject({ ok: false, code: "not_applicable" });
    await drain();
    expect(await mailbox(db, id)).toMatchObject({ archived: true });
    expect(await decisionFor(db, id)).toMatchObject({ status: "applied" });
    expect((await listFailures(db, ACCOUNT)).actions).toEqual([]);
  });
});

describe("an outbound email that may or may not have been sent", () => {
  /** Approve a held lead email, then simulate the worker dying mid-send: the action ends up "unknown". */
  async function unconfirmed(email: string) {
    await leadRule();
    const lead = await heldLead(email);
    await bulkDecide(db, ACCOUNT, [{ id: lead.actionId, decision: "approve" }]);
    // The worker reserved the lead and started sending, then died before the provider answered.
    await db.query("insert into leads_contacted (mail_account_id, email, action_id) values ($1, $2, $3)", [ACCOUNT, email, lead.actionId]);
    await db.query("update actions_log set status = 'executing' where id = $1", [lead.actionId]);
    await drain();
    expect(await statusOf(lead.actionId)).toBe("unknown");
    expect(await sent(db)).toHaveLength(0);
    return lead;
  }

  it("is never re-sent by a plain retry", async () => {
    const lead = await unconfirmed("maybe@acme.test");
    expect((await listFailures(db, ACCOUNT)).actions).toMatchObject([{ id: lead.actionId, status: "unknown", tier: 2 }]);

    const before = (await db.query("select count(*)::int as n from jobs"))[0].n;
    expect(await retryFailedAction(db, ACCOUNT, lead.actionId)).toMatchObject({ ok: false, code: "needs_confirmation" });
    // Approving it again does nothing either.
    expect((await bulkDecide(db, ACCOUNT, [{ id: lead.actionId, decision: "approve" }]))[0]).toMatchObject({ ok: true, outcome: "already_approved" });
    // Nor does putting every finished job back in the queue.
    await db.query("update jobs set status = 'queued', run_at = now()");
    await drain();

    expect((await db.query("select count(*)::int as n from jobs"))[0].n).toBe(before);
    expect(await statusOf(lead.actionId)).toBe("unknown");
    expect(await sent(db)).toHaveLength(0);
  });

  it("records it as sent when the user says it was, without sending anything", async () => {
    const lead = await unconfirmed("was-sent@acme.test");
    expect(await resolveOutbound(db, OTHER, lead.actionId, "was_sent")).toMatchObject({ ok: false, code: "not_found" });
    expect(await statusOf(lead.actionId)).toBe("unknown");

    expect(await resolveOutbound(db, ACCOUNT, lead.actionId, "was_sent")).toEqual({ ok: true });
    await drain();
    expect(await sent(db)).toHaveLength(0);
    const [action] = await db.query("select status, error, result from actions_log where id = $1", [lead.actionId]);
    expect(action).toMatchObject({ status: "applied", error: null, result: { confirmedByUser: true } });
    expect(await decisionFor(db, lead.messageId)).toMatchObject({ status: "applied" });
    expect(await events(lead.actionId)).toMatchObject([{ kind: "approved" }, { kind: "confirmed_sent" }]);
    // The lead stays on record as contacted, so nobody emails them a second time.
    expect(await db.query("select 1 from leads_contacted where email = 'was-sent@acme.test'")).toHaveLength(1);
    // Settled means settled.
    expect(await resolveOutbound(db, ACCOUNT, lead.actionId, "not_sent_send_now")).toMatchObject({ ok: false, code: "not_applicable" });
    await drain();
    expect(await sent(db)).toHaveLength(0);
  });

  it("sends it exactly once after the user confirms it was not sent", async () => {
    const lead = await unconfirmed("not-sent@acme.test");
    expect(await resolveOutbound(db, OTHER, lead.actionId, "not_sent_send_now")).toMatchObject({ ok: false, code: "not_found" });
    await drain();
    expect(await sent(db)).toHaveLength(0);

    expect(await resolveOutbound(db, ACCOUNT, lead.actionId, "not_sent_send_now")).toEqual({ ok: true });
    // A double click must not queue a second send.
    expect(await resolveOutbound(db, ACCOUNT, lead.actionId, "not_sent_send_now")).toMatchObject({ ok: false, code: "not_applicable" });
    await drain();

    expect((await sent(db)).map((m) => m.to_email)).toEqual(["not-sent@acme.test"]);
    expect(await statusOf(lead.actionId)).toBe("applied");
    expect(await decisionFor(db, lead.messageId)).toMatchObject({ status: "applied" });
    expect((await events(lead.actionId)).map((e) => e.kind)).toEqual(["approved", "resend_requested"]);
    expect((await listFailures(db, ACCOUNT)).actions).toEqual([]);
  });

  it("treats a send the provider rejected the same way: no retry without the confirmation", async () => {
    await leadRule();
    const lead = await heldLead("bounced@acme.test");
    await bulkDecide(db, ACCOUNT, [{ id: lead.actionId, decision: "approve" }]);
    await drain(fakePlanner(), failing("send", "smtp timeout"));
    expect(await statusOf(lead.actionId)).toBe("failed");

    expect(await retryFailedAction(db, ACCOUNT, lead.actionId)).toMatchObject({ ok: false, code: "needs_confirmation" });
    await drain();
    expect(await sent(db)).toHaveLength(0);

    expect(await resolveOutbound(db, ACCOUNT, lead.actionId, "not_sent_send_now")).toEqual({ ok: true });
    await drain();
    expect((await sent(db)).map((m) => m.to_email)).toEqual(["bounced@acme.test"]);
  });

  it("refuses to treat a reversible action as an outbound one", async () => {
    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });
    const id = await deliver(db, { from: "billing@shop.test", subject: "Receipt", body: "x" });
    await drain(fakePlanner(), failing("archive"));
    const [action] = await actionsFor(db, id);
    expect(await resolveOutbound(db, ACCOUNT, action.id, "was_sent")).toMatchObject({ ok: false, code: "not_applicable" });
    expect(await statusOf(action.id)).toBe("failed");
  });
});
