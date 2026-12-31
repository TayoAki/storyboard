import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  addDoNotContact, answerHeld, claimStep, createContact, enrollPeople, getSequence, mergePeople, noteAnswer, prepareStep, setSequenceStatus, stopEnrollments, undoMerge, updateSequence, type Db,
} from "@app/db";
import { ACCOUNT, deliver, reset, setupDb } from "./harness";
import { draftsLeft, due, enrollment, LEAD, leadInSequence, patched, run, sends, SEQUENCE, startSequence, statuses, wentOut } from "./sequence-helpers";

/** What happens when two things happen at once. In every case: never two emails, and never one after the person said something. */
let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const sbx = (id: string, extra: string) => db.query(`insert into sandbox_messages (id, mail_account_id, thread_id, kind, from_email, to_email, subject, body) values ($1, $2, ${extra}, 'inbound', $3, 'me@mycompany.com', 'Re', 'Hello')`, [id, ACCOUNT, LEAD]);

describe("a reply while a step is on its way", () => {
  it("that the app has not been told about is found in the mailbox before the draft is made", async () => {
    await leadInSequence(db);
    await due(db);
    await sbx("silent", "'t_new'"); // no event: the push is late
    await run(db);
    expect(await wentOut(db)).toEqual([]);
    expect(await enrollment(db)).toMatchObject({ status: "stopped", stop_code: "reply" });
    expect(await draftsLeft(db)).toEqual([]);
  });

  it("that arrives while the draft is being saved stops the send, and the draft goes again", async () => {
    await leadInSequence(db);
    await due(db);
    await run(db, patched((mail) => ({ saveDraft: async (input) => { const saved = await mail.saveDraft(input); await sbx("during", "'t_new'"); return saved; } })));
    expect(await wentOut(db)).toEqual([]);
    expect(await statuses(db)).toEqual(["dropped"]);
    expect(await draftsLeft(db)).toEqual([]);
    expect(await enrollment(db)).toMatchObject({ status: "stopped", stop_code: "reply" });
  });

  it("that is processed after the last look at the mailbox is seen by the claim", async () => {
    await leadInSequence(db);
    await due(db);
    await run(db, patched((mail) => ({
      getDraft: async (id) => {
        await noteAnswer(db, ACCOUNT, { messageId: "late", threadId: "t_new", from: LEAD, at: new Date(), automatic: false, stop: false });
        return mail.getDraft(id);
      },
    })));
    expect(await wentOut(db)).toEqual([]);
    expect(await draftsLeft(db)).toEqual([]);
  });

  it("is seen even when only the app's record of the email exists yet", async () => {
    await leadInSequence(db);
    await due(db);
    await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status) values ('d1', $1, 'm1', 't1', $2, 'Re', 'No rule', 'no_match')", [ACCOUNT, LEAD]);
    await run(db);
    expect(await wentOut(db)).toEqual([]);
    expect(await enrollment(db)).toMatchObject({ stop_code: "reply" });
  });

  it("that arrives when the email is already leaving lets that one go, and nothing after it", async () => {
    await leadInSequence(db);
    await due(db);
    await run(db, patched((mail) => ({
      sendDraft: async (id) => { await noteAnswer(db, ACCOUNT, { messageId: "cross", threadId: "t_new", from: LEAD, at: new Date(), automatic: false, stop: true }); return mail.sendDraft(id); },
    })));
    expect(await statuses(db)).toEqual(["sent"]);
    expect(await enrollment(db)).toMatchObject({ status: "stopped", stop_code: "unsubscribe", run_at: null });
    await due(db);
    await run(db);
    expect(await wentOut(db)).toHaveLength(1);
  });

  it("nothing goes out while the mailbox cannot be read", async () => {
    await leadInSequence(db);
    await due(db);
    await run(db, patched(() => ({ listThreads: async () => { throw new Error("Service unavailable"); } })));
    expect(await wentOut(db)).toEqual([]);
    const waiting = await enrollment(db);
    expect(waiting.status).toBe("active");
    expect(waiting.run_at.getTime()).toBeGreaterThan(Date.now()); // looked at again in an hour
    await due(db);
    await run(db);
    expect(await wentOut(db)).toHaveLength(1);
  });
});

describe("two workers", () => {
  it("with a job each for the same step send it once", async () => {
    for (let round = 0; round < 5; round++) {
      await reset(db);
      const { enrollmentId } = await leadInSequence(db);
      await due(db);
      for (let i = 0; i < 4; i++) await db.query("insert into jobs (type, key, payload) values ('sequence-step', $1, $2)", [`double:${i}`, JSON.stringify({ accountId: ACCOUNT, enrollmentId })]);
      await Promise.all([run(db), run(db), run(db), run(db)]);
      expect(await wentOut(db)).toHaveLength(1);
      expect(await statuses(db)).toEqual(["sent"]);
      expect(await draftsLeft(db)).toEqual([]);
    }
  });

  it("claiming one send: exactly one is told to send", async () => {
    const { enrollmentId } = await leadInSequence(db);
    await due(db);
    const ready = await prepareStep(db, ACCOUNT, enrollmentId, "1");
    if (ready.do !== "write") throw new Error("Expected something to write");
    await db.query("update sequence_sends set status = 'ready', draft_id = 'd' where id = $1", [ready.send.id]);
    const claims = await Promise.all(Array.from({ length: 8 }, () => claimStep(db, ACCOUNT, ready.send.id)));
    expect(claims.filter((claim) => claim === "send")).toHaveLength(1);
    expect(claims.filter((claim) => claim === "gone")).toHaveLength(7);
  });

  it("a send or a stop: whichever is first wins, and both agree", async () => {
    for (let round = 0; round < 10; round++) {
      await reset(db);
      const { enrollmentId } = await leadInSequence(db);
      await due(db);
      await Promise.all([run(db), addDoNotContact(db, ACCOUNT, [LEAD])]);
      await run(db);
      const out = await wentOut(db);
      const list = await statuses(db);
      expect(out.length).toBeLessThanOrEqual(1);
      expect(out.length).toBe(list.filter((status) => status === "sent").length);
      expect(await enrollment(db, enrollmentId)).toMatchObject({ status: "stopped" });
      expect(await draftsLeft(db)).toEqual([]);
    }
  });

  it("stay under the daily limit together", async () => {
    const { sequenceId } = await leadInSequence(db, { dailyCap: 2 });
    for (let i = 0; i < 5; i++) {
      const contactId = await createContact(db, ACCOUNT, { name: `Person ${i}`, emails: [`p${i}@firm${i}.test`] });
      await db.query(`insert into leads (id, mail_account_id, contact_id, title, stage_id, source_rule_id, trusted, trusted_email) select $1, $2, $3, 'x', (select id from lead_stages where kind = 'open' limit 1), 'rule_leads', true, $4`, [`l${i}`, ACCOUNT, contactId, `p${i}@firm${i}.test`]);
      await enrollPeople(db, ACCOUNT, sequenceId, [{ contactId }], { userId: "user_test" });
    }
    await due(db);
    await Promise.all([run(db), run(db), run(db)]);
    expect(await wentOut(db)).toHaveLength(2);
  });
});

describe("an interrupted or refused send", () => {
  it("is never repeated by itself; the user says what happened", async () => {
    const { enrollmentId } = await leadInSequence(db);
    await due(db);
    // The email leaves, and the worker dies before it can write that down: the job comes back.
    const ready = await prepareStep(db, ACCOUNT, enrollmentId, "77");
    if (ready.do !== "write") throw new Error("Expected something to write");
    await db.query("update sequence_sends set status = 'sending' where id = $1", [ready.send.id]);
    expect(await prepareStep(db, ACCOUNT, enrollmentId, "78")).toEqual({ do: "nothing" }); // another job leaves it alone
    expect(await statuses(db)).toEqual(["sending"]);
    expect(await prepareStep(db, ACCOUNT, enrollmentId, "77")).toEqual({ do: "nothing" });
    expect(await statuses(db)).toEqual(["unknown"]);
    expect(await enrollment(db)).toMatchObject({ status: "held", reason: expect.stringContaining("may or may not") });
    await due(db);
    await run(db);
    expect(await wentOut(db)).toEqual([]);

    expect(await answerHeld(db, ACCOUNT, enrollmentId, "went_out", null)).toBe(true);
    expect(await answerHeld(db, ACCOUNT, enrollmentId, "try_again", null)).toBe(false); // answered once
    expect(await enrollment(db)).toMatchObject({ status: "active", position: 2 });
  });

  it("a refusal holds the person; 'try again' makes one new attempt", async () => {
    const { enrollmentId } = await leadInSequence(db);
    await due(db);
    let calls = 0;
    await run(db, patched(() => ({ sendDraft: async () => { calls++; throw new Error("Quota exceeded"); } })));
    expect(calls).toBe(1);
    expect(await enrollment(db)).toMatchObject({ status: "held", reason: expect.stringContaining("Quota exceeded") });
    await answerHeld(db, ACCOUNT, enrollmentId, "try_again", null);
    await run(db);
    expect(await wentOut(db)).toHaveLength(1);
    expect(await statuses(db)).toEqual(["not_sent", "sent"]);
  });

  it("a draft that could not be saved is not saved twice", async () => {
    await leadInSequence(db);
    await due(db);
    let calls = 0;
    await run(db, patched(() => ({ saveDraft: async () => { calls++; throw new Error("timeout"); } })));
    expect(calls).toBe(1);
    expect(await enrollment(db)).toMatchObject({ status: "held" });
  });

  it("a draft the user changes or deletes in that moment is theirs", async () => {
    await leadInSequence(db);
    await due(db);
    await run(db, patched((mail) => ({ getDraft: async (id) => { await db.query("update sandbox_messages set body = 'My own words' where id = $1", [id]); return mail.getDraft(id); } })));
    expect(await wentOut(db)).toEqual([]);
    expect(await sends(db)).toMatchObject([{ status: "drafted", mode_reason: "You changed the draft before it went out" }]);
  });
});

describe("a sequence edited, paused or stopped while a step is being written", () => {
  it.each([
    ["edited", async (id: string) => { const now = (await getSequence(db, ACCOUNT, id))!; await updateSequence(db, ACCOUNT, id, { ...SEQUENCE, steps: [{ ...now.steps[0]!, waitHours: 1, body: "Newer words" }] }, "user_test"); }],
    ["paused", (id: string) => setSequenceStatus(db, ACCOUNT, id, "paused", "user_test")],
    ["archived", (id: string) => setSequenceStatus(db, ACCOUNT, id, "archived", "user_test")],
    ["stopped", async () => { await stopEnrollments(db, ACCOUNT, [(await enrollment(db)).id], null); }],
  ])("%s: the old text never goes out", async (what, change) => {
    const { sequenceId } = await leadInSequence(db);
    await due(db);
    let once = true;
    await run(db, patched((mail) => ({ saveDraft: async (input) => { const saved = await mail.saveDraft(input); if (once) { once = false; await change(sequenceId); } return saved; } })));
    const out = await wentOut(db);
    expect(out.some((mail) => mail.body.includes("did you see my email"))).toBe(false);
    expect(out).toHaveLength(what === "edited" ? 1 : 0);
    if (what === "edited") expect(out[0].body).toContain("Newer words");
    expect(await draftsLeft(db)).toEqual([]);
    if (what === "paused") {
      await setSequenceStatus(db, ACCOUNT, sequenceId, "active", "user_test");
      await run(db);
      expect(await wentOut(db)).toHaveLength(1);
    }
  });
});

describe("two entries merged while one of them is in a sequence", () => {
  const second = (extra: string[] = ["dana@home.test"]) => createContact(db, ACCOUNT, { name: "Dana R", emails: extra });

  it("goes on for the merged person, to the same address, and hears an answer from either", async () => {
    const { contactId, enrollmentId } = await leadInSequence(db);
    const other = await second();
    await mergePeople(db, ACCOUNT, other, contactId);
    expect(await enrollment(db, enrollmentId)).toMatchObject({ contact_id: other, email: LEAD, status: "active" });
    await due(db);
    await run(db);
    expect((await wentOut(db)).map((mail) => mail.to_email)).toEqual([LEAD]);
    await deliver(db, { from: "dana@home.test", subject: "Hi", body: "Got it" });
    await run(db);
    expect(await enrollment(db, enrollmentId)).toMatchObject({ status: "stopped", stop_code: "reply" });
  });

  it("stops when the other address is on the do-not-contact list, also when the merge comes mid-send", async () => {
    const { contactId } = await leadInSequence(db);
    const other = await second();
    await addDoNotContact(db, ACCOUNT, ["dana@home.test"]);
    await due(db);
    await run(db, patched((mail) => ({ saveDraft: async (input) => { const saved = await mail.saveDraft(input); await mergePeople(db, ACCOUNT, other, contactId); return saved; } })));
    expect(await wentOut(db)).toEqual([]);
    expect(await enrollment(db)).toMatchObject({ status: "stopped", stop_code: "do_not_contact" });
  });

  it("in the same sequence twice: one goes on, one email per step", async () => {
    const { sequenceId, contactId, enrollmentId } = await leadInSequence(db);
    const other = await second();
    await enrollPeople(db, ACCOUNT, sequenceId, [{ contactId: other }], { userId: "user_test" });
    await db.query("update leads set trusted = trusted");
    await due(db);
    await db.query("update jobs set run_at = now() + interval '1 day' where payload->>'enrollmentId' <> $1 and type = 'sequence-step'", [enrollmentId]);
    await run(db);
    await mergePeople(db, ACCOUNT, other, contactId);
    const rows = await db.query("select id, status, stop_code from sequence_enrollments order by status");
    expect(rows).toMatchObject([{ id: enrollmentId, status: "active" }, { status: "stopped", stop_code: "merged" }]);
    await due(db);
    await run(db);
    expect(await wentOut(db)).toHaveLength(2);
  });

  it("and undone: the sequence goes back with its person", async () => {
    const { contactId, enrollmentId } = await leadInSequence(db);
    const other = await second();
    const merge = await mergePeople(db, ACCOUNT, other, contactId);
    expect(await undoMerge(db, ACCOUNT, merge)).toEqual({ contactId });
    expect(await enrollment(db, enrollmentId)).toMatchObject({ contact_id: contactId, status: "active" });
    await due(db);
    await run(db);
    expect(await wentOut(db)).toHaveLength(1);
  });
});

it("a sequence started by its lead rule is not mistaken for something the user wrote", async () => {
  await startSequence(db);
  await leadInSequence(db, { name: "Other" });
  // A real mailbox reports sent mail as well: the lead email, then the step.
  const [lead] = await db.query("select id from sandbox_messages where kind = 'sent'");
  await db.query("update sandbox_messages set created_at = now() + interval '1 second' where id = $1", [lead.id]);
  await db.query("insert into jobs (type, key, payload) values ('process-message', 'own1', $1)", [JSON.stringify({ accountId: ACCOUNT, messageId: lead.id })]);
  await run(db);
  expect(await enrollment(db)).toMatchObject({ status: "active" });
  await due(db);
  await run(db);
  const [step] = await db.query("select message_id from sequence_sends where status = 'sent'");
  await db.query("insert into jobs (type, key, payload) values ('process-message', 'own2', $1)", [JSON.stringify({ accountId: ACCOUNT, messageId: step.message_id })]);
  await run(db);
  expect(await enrollment(db)).toMatchObject({ status: "active", position: 2 });
});
