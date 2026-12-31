import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  addDoNotContact, createContact, createLead, enrollPeople, getEnrollment, getLead, getSequence, moveLead, requestSendDraft, saveNotifySettings, DEFAULT_NOTIFY_SETTINGS, setSequenceStatus, stopEnrollments, updateSequence, type Db,
} from "@app/db";
import { ACCOUNT, deliver, OWNER, reset, setupDb } from "./harness";
import { draftsLeft, due, enrollment, FORM, LEAD, leadInSequence, leadMail, leadRule, run, sends, SEQUENCE, startSequence, statuses, wentOut } from "./sequence-helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const answer = (extra: Record<string, unknown> = {}) => deliver(db, { from: LEAD, subject: "Re: hello", body: "Yes, let us talk.", ...extra });

describe("leads from the lead rule", () => {
  it("makes one lead per email, trusted only under the lead rule's own conditions", async () => {
    await leadRule(db);
    const id = await leadMail(db);
    await run(db);
    const [lead] = await db.query("select l.*, s.name as stage from leads l join lead_stages s on s.id = l.stage_id");
    expect(lead).toMatchObject({ title: "Acme", stage: "New", trusted: true, trusted_email: LEAD, source: "Website leads", source_message_id: id, created_by: "rule" });
    // The same person asks again: a line in the history, not a second lead.
    await leadMail(db);
    await run(db);
    expect(await db.query("select 1 from leads")).toHaveLength(1);
    expect(await db.query("select 1 from people_events where kind = 'lead_again'")).toHaveLength(1);
  });

  it("does not trust a lead whose sender failed the checks, or from a rule that may not send", async () => {
    await leadRule(db);
    await leadMail(db, LEAD, { authPass: false });
    await run(db);
    expect((await db.query("select trusted, trusted_email from leads"))[0]).toEqual({ trusted: false, trusted_email: null });
    await reset(db);
    await leadRule(db, { trustLevel: "auto_reversible" });
    await leadMail(db);
    await run(db);
    expect((await db.query("select trusted from leads"))[0]).toEqual({ trusted: false });
  });

  it("trusts a rule that goes by the sender's category only when the category is not the AI's word", async () => {
    for (const source of ["user", "ai"]) {
      await reset(db);
      await db.query("insert into sender_categories (id, mail_account_id, name) values ('cat', $1, 'Form tools')", [ACCOUNT]);
      await db.query("insert into senders (id, mail_account_id, email, domain, first_seen_at, last_seen_at) values ('snd', $1, $2, 'forms.example', now(), now())", [ACCOUNT, FORM]);
      await db.query("insert into sender_category_assignments (sender_id, mail_account_id, category_id, source) values ('snd', $1, 'cat', $2)", [ACCOUNT, source]);
      await leadRule(db, { conditions: { category: "Form tools" } });
      await leadMail(db);
      await run(db);
      expect(await db.query("select trusted from leads")).toEqual([{ trusted: source === "user" }]);
    }
  });

  it("starts the sequence chosen for the rule, by itself, unless it is paused", async () => {
    await leadRule(db);
    const sequenceId = await startSequence(db, { enrollRuleId: "rule_leads" });
    await leadMail(db);
    await run(db);
    expect(await enrollment(db)).toMatchObject({ status: "active", email: LEAD, sequence_id: sequenceId });
    await setSequenceStatus(db, ACCOUNT, sequenceId, "paused", "user_test");
    await leadMail(db, "lee@other.test");
    await run(db);
    expect(await db.query("select 1 from sequence_enrollments")).toHaveLength(1);
  });
});

describe("a sequence that may send", () => {
  it("sends each step once, when due, the second as a reply in the same conversation, and then ends", async () => {
    await leadInSequence(db);
    await run(db);
    expect(await wentOut(db)).toEqual([]); // not due yet
    await due(db);
    await run(db);
    const [first] = await wentOut(db);
    expect(first).toMatchObject({ to_email: LEAD, subject: "A quick question, Dana" });
    expect(first.body).toContain("Hi Dana, did you see my email?");
    expect(first.body).toContain("I will not write again");
    expect(await enrollment(db)).toMatchObject({ status: "active", position: 2 });
    await run(db);
    expect(await wentOut(db)).toHaveLength(1);
    await due(db);
    await run(db);
    const all = await wentOut(db);
    expect(all).toHaveLength(2);
    expect(all[1]).toMatchObject({ subject: "Re: A quick question, Dana", thread_id: first.thread_id });
    expect(await enrollment(db)).toMatchObject({ status: "finished", run_at: null });
    expect(await statuses(db)).toEqual(["sent", "sent"]);
    expect(await draftsLeft(db)).toEqual([]);
  });

  it.each([
    ["the sequence may not send", async () => { await db.query("update sequences set auto_send = false"); }, "not allowed to send"],
    ["the lead is not trusted", async () => { await db.query("update leads set trusted = false"); }, "did not come from a trusted"],
    ["the address is not the reported one", async () => { await db.query("update leads set trusted_email = 'x@acme.test'"); }, "not the one the form tool reported"],
    ["the rule may no longer send", async () => { await db.query("update rules set trust_level = 'auto_reversible'"); }, "may not send by itself any more"],
    ["the rule is off", async () => { await db.query("update rules set enabled = false"); }, "switched off"],
    ["the rule is gone", async () => { await db.query("delete from rules"); }, "is gone"],
    ["the lead is deleted from the person", async () => { await db.query("update sequence_enrollments set lead_id = null"); }, "not in the sequence as a lead"],
  ])("only makes a draft when %s", async (_name, change, why) => {
    await leadInSequence(db);
    await change();
    await due(db);
    await run(db);
    expect(await wentOut(db)).toEqual([]);
    expect(await sends(db)).toMatchObject([{ status: "drafted", mode: "draft", mode_reason: expect.stringContaining(why) }]);
    expect(await draftsLeft(db)).toHaveLength(1);
    expect(await enrollment(db)).toMatchObject({ status: "drafted" });
  });

  it("keeps to the sequence's and the lead rule's daily limits, counting every automatic lead email", async () => {
    const { enrollmentId } = await leadInSequence(db, { dailyCap: 1 });
    await db.query("update rules set lead_source = jsonb_set(lead_source, '{dailyCap}', '1')"); // the lead email itself used it up
    await due(db);
    await run(db);
    expect(await wentOut(db)).toEqual([]);
    const waiting = await enrollment(db, enrollmentId);
    expect(waiting.status).toBe("active");
    expect(waiting.run_at.getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);

    await db.query("update rules set lead_source = jsonb_set(lead_source, '{dailyCap}', '20')");
    await due(db);
    await run(db);
    expect(await wentOut(db)).toHaveLength(1);
    await due(db);
    await run(db); // the second step would be the sequence's second email in 24 hours
    expect(await wentOut(db)).toHaveLength(1);
  });

  it("waits for its hours, and through quiet hours", async () => {
    await leadInSequence(db);
    const hour = new Date().getUTCHours();
    const clock = (h: number) => `${String((h + 24) % 24).padStart(2, "0")}:00`;
    await saveNotifySettings(db, ACCOUNT, { ...DEFAULT_NOTIFY_SETTINGS, quiet: { on: true, start: clock(hour), end: clock(hour + 2) } });
    await due(db);
    await run(db);
    expect(await wentOut(db)).toEqual([]);
    expect((await enrollment(db)).run_at.getTime()).toBeGreaterThan(Date.now());
    await saveNotifySettings(db, ACCOUNT, DEFAULT_NOTIFY_SETTINGS);
    await due(db);
    await run(db);
    expect(await wentOut(db)).toHaveLength(1);
  });
});

describe("what ends it", () => {
  const nothingMore = async (code: string) => {
    expect(await enrollment(db)).toMatchObject({ status: "stopped", stop_code: code, run_at: null });
    await db.query("update jobs set run_at = now() where status = 'queued'");
    await run(db);
    expect(await wentOut(db)).toEqual([]);
  };

  it("any answer, from any of their addresses", async () => {
    const { contactId } = await leadInSequence(db);
    await db.query("insert into people_addresses (mail_account_id, email, contact_id) values ($1, 'dana.home@mail.test', $2)", [ACCOUNT, contactId]);
    await answer({ from: "dana.home@mail.test" });
    await run(db);
    await nothingMore("reply");
  });

  it("an answer stops it at once, also while the AI model is down and the rules cannot run", async () => {
    await leadInSequence(db);
    await db.query("update rules set conditions = '{}'");
    await db.query("insert into rules (id, mail_account_id, name, instructions, position) values ('ai', $1, 'Needs AI', 'Anything', 9)", [ACCOUNT]);
    await answer({ body: "stop" });
    await run(db); // the planner of these tests throws when a model is asked
    expect((await db.query("select status from jobs where type = 'process-message' order by id desc limit 1"))[0].status).toBe("dead");
    await nothingMore("unsubscribe");
  });

  it("a colleague who answers in the conversation", async () => {
    await leadInSequence(db);
    await due(db);
    await run(db);
    const [{ thread_id }] = await wentOut(db);
    await deliver(db, { from: "boss@elsewhere.test", subject: "Re", body: "Dana left. I took over.", threadId: thread_id });
    await run(db);
    expect(await enrollment(db)).toMatchObject({ status: "stopped", stop_code: "reply" });
  });

  it("'stop', which also puts them on the do-not-contact list for every later sequence", async () => {
    const { contactId } = await leadInSequence(db);
    await answer({ body: "Stop\n\nOn Mon, you wrote:\n> hello" });
    await run(db);
    await nothingMore("unsubscribe");
    expect(await db.query("select value, source from do_not_contact")).toEqual([{ value: LEAD, source: "unsubscribe" }]);
    const other = await startSequence(db, { name: "Another" });
    expect((await enrollPeople(db, ACCOUNT, other, [{ contactId }], { userId: "user_test" })).refused).toMatchObject([{ reason: expect.stringContaining("do-not-contact") }]);
  });

  it("our own words quoted below their answer are not a wish to stop", async () => {
    await leadInSequence(db);
    await answer({ body: "Sounds good!\n\nOn Mon, me wrote:\n> Reply stop and I will not write again. Unsubscribe me" });
    await run(db);
    await nothingMore("reply");
    expect(await db.query("select 1 from do_not_contact")).toHaveLength(0);
  });

  it("a returned email; a forged one about somebody else changes nothing", async () => {
    await leadInSequence(db);
    await deliver(db, { from: "mailer-daemon@mail.test", subject: "Undelivered Mail Returned to Sender", body: "550 5.1.1 stranger@nobody.test: user unknown" });
    await run(db);
    expect(await enrollment(db)).toMatchObject({ status: "active" });
    await deliver(db, { from: "mailer-daemon@mail.test", subject: "Undelivered Mail Returned to Sender", body: `550 5.1.1 <${LEAD}>: user unknown` });
    await run(db);
    await nothingMore("bounce");
    expect(await db.query("select value, source from do_not_contact")).toEqual([{ value: LEAD, source: "bounce" }]);
  });

  it("an out-of-office note only makes the next step wait", async () => {
    await leadInSequence(db);
    await db.query("update sequence_enrollments set run_at = now() + interval '1 hour'");
    await answer({ subject: "Out of office", body: "Back on Monday.", headers: { "Auto-Submitted": "auto-replied" } });
    await run(db);
    const waiting = await enrollment(db);
    expect(waiting.status).toBe("active");
    expect(waiting.run_at.getTime()).toBeGreaterThan(Date.now() + 2.9 * 86_400_000);
  });

  it("the do-not-contact list, by address and by domain", async () => {
    await leadInSequence(db);
    expect(await addDoNotContact(db, ACCOUNT, ["acme.test", "nonsense"])).toMatchObject({ added: 1, stopped: 1, notUnderstood: ["nonsense"] });
    await nothingMore("do_not_contact");
  });

  it("an entry that got onto the list without stopping them is still seen when the step is due", async () => {
    await leadInSequence(db);
    await db.query("insert into do_not_contact (id, mail_account_id, value, kind) values ('x', $1, $2, 'address')", [ACCOUNT, LEAD]);
    await due(db);
    await run(db);
    await nothingMore("do_not_contact");
  });

  it("closing the lead, taking them out, and writing to them yourself", async () => {
    const { leadId, contactId, sequenceId } = await leadInSequence(db);
    const [won] = await db.query("select id from lead_stages where kind = 'won'");
    await moveLead(db, ACCOUNT, leadId, { stageId: won.id }, null);
    await nothingMore("closed");
    expect((await getLead(db, ACCOUNT, leadId))!.closedAt).not.toBeNull();

    const again = (await enrollPeople(db, ACCOUNT, sequenceId, [{ contactId }], { userId: "user_test" })).started[0]!;
    expect(await stopEnrollments(db, ACCOUNT, [again], null)).toBe(1);
    const third = (await enrollPeople(db, ACCOUNT, sequenceId, [{ contactId }], { userId: "user_test" })).started[0]!;
    await due(db);
    // Written in another mail program: only the mailbox knows about it.
    await db.query("insert into sandbox_messages (id, mail_account_id, thread_id, kind, from_email, to_email, subject, body) values ('own', $1, 't_own', 'sent', $2, $3, 'Thanks for the call', 'x')", [ACCOUNT, OWNER, LEAD]);
    await run(db);
    expect(await enrollment(db, third)).toMatchObject({ status: "stopped", stop_code: "wrote" });
    expect(await sends(db)).toMatchObject([{ status: "dropped" }]);
  });
});

describe("steps that only make a draft", () => {
  const byHand = async () => {
    const contactId = await createContact(db, ACCOUNT, { name: "Lee Park", emails: ["lee@park.test"] });
    await createLead(db, ACCOUNT, { contactId }, null);
    const sequenceId = await startSequence(db);
    await enrollPeople(db, ACCOUNT, sequenceId, [{ contactId }], { userId: "user_test" });
    await due(db);
    await run(db);
    return { contactId, sequenceId };
  };
  const look = async () => { await db.query("update jobs set run_at = now() where type = 'sequence-watch' and status = 'queued'"); await run(db); };

  it("wait until the user sends the draft, then go on from that moment", async () => {
    await byHand();
    expect(await wentOut(db)).toEqual([]);
    const [draft] = await draftsLeft(db);
    await db.query("update jobs set run_at = now() + interval '1 day' where type = 'sequence-watch'");
    await run(db);
    expect(await enrollment(db)).toMatchObject({ status: "drafted" });
    await requestSendDraft(db, { accountId: ACCOUNT, draftId: draft.id });
    await run(db);
    await look();
    expect(await statuses(db)).toEqual(["sent_by_user"]);
    const next = await enrollment(db);
    expect(next).toMatchObject({ status: "active", position: 2 });
    expect(next.run_at.getTime()).toBeGreaterThan(Date.now() + 71 * 3_600_000);
  });

  it("end when the user deletes the draft", async () => {
    await byHand();
    await db.query("delete from sandbox_messages where kind = 'draft'");
    await look();
    expect(await enrollment(db)).toMatchObject({ status: "stopped", stop_code: "draft_gone" });
  });

  it("show every step as it would go out", async () => {
    await byHand();
    const detail = (await getEnrollment(db, ACCOUNT, (await enrollment(db)).id))!;
    expect(detail.steps.map((step) => [step.subject, step.send?.status ?? null])).toEqual([["A quick question, Lee", "drafted"], ["Re: A quick question, Lee", null]]);
    expect(await getEnrollment(db, "acct_none", detail.person.id)).toBeNull();
  });
});

describe("a sequence that is changed while people are in it", () => {
  it("pausing holds everybody, and switching it on goes on where they were", async () => {
    const { sequenceId } = await leadInSequence(db);
    await setSequenceStatus(db, ACCOUNT, sequenceId, "paused", "user_test");
    await due(db);
    await run(db);
    expect(await sends(db)).toEqual([]);
    expect(await enrollment(db)).toMatchObject({ status: "active" });
    await setSequenceStatus(db, ACCOUNT, sequenceId, "active", "user_test");
    await run(db);
    expect(await wentOut(db)).toHaveLength(1);
  });

  it("uses the new text, never repeats a step they had, and skips one that was taken out", async () => {
    const { sequenceId } = await leadInSequence(db);
    await due(db);
    await run(db);
    const now = (await getSequence(db, ACCOUNT, sequenceId))!;
    const [first, second] = now.steps;
    // The second step goes; the first moves to the end; a new one comes in between.
    await updateSequence(db, ACCOUNT, sequenceId, { ...SEQUENCE, version: now.version, steps: [{ waitHours: 24, mode: "send", subject: "New start", body: "New" }, { ...first!, waitHours: 24 }, { waitHours: 24, mode: "send", subject: "Last", body: "Bye" }] }, "user_test");
    await expect(updateSequence(db, ACCOUNT, sequenceId, { ...SEQUENCE, version: now.version }, "user_test")).rejects.toThrow("changed somewhere else");
    expect(second).toBeDefined();
    const after = (await getSequence(db, ACCOUNT, sequenceId))!;
    expect(await enrollment(db)).toMatchObject({ status: "active", position: 3, next_step_id: after.steps[2]!.id }); // what follows the step they had
    await due(db);
    await run(db);
    expect((await wentOut(db)).map((mail) => mail.subject)).toEqual(["A quick question, Dana", "Last"]);

    await reset(db);
    const again = await leadInSequence(db);
    const old = (await getSequence(db, ACCOUNT, again.sequenceId))!;
    await updateSequence(db, ACCOUNT, again.sequenceId, { ...SEQUENCE, steps: [old.steps[1]!, { ...old.steps[0]!, body: "Changed text" }].map((step, i) => ({ ...step, subject: step.subject || "Opening", waitHours: 24 * (i + 1) })) }, "user_test");
    expect(await enrollment(db)).toMatchObject({ next_step_id: old.steps[0]!.id, position: 2 });
    await due(db);
    await run(db);
    const [out] = await wentOut(db);
    expect(out.body).toContain("Changed text");
    expect(await enrollment(db)).toMatchObject({ status: "finished" });
  });
});
