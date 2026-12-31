import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { enrollPeople, getSequence, setSequenceStatus, updateSequence, type Db } from "@app/db";
import { ACCOUNT, reset, setupDb } from "./harness";
import { draftsLeft, due, enrollment, leadInSequence, leadMail, leadRule, patched, run, sends, SEQUENCE, startSequence, wentOut } from "./sequence-helpers";

/** A sequence never does for somebody what they may not do by hand, whenever they lost the right. */
const COLLEAGUE = "user_colleague";
let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => {
  await reset(db);
  await db.query("insert into users (id, email) values ($1, 'colleague@mycompany.test') on conflict do nothing", [COLLEAGUE]);
  await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ($1, $2, 'member')", [COLLEAGUE, ACCOUNT]);
});
afterAll(() => db.close());

const demote = () => db.query("update mailbox_members set role = 'viewer' where user_id = $1", [COLLEAGUE]);
const remove = () => db.query("delete from mailbox_members where user_id = $1", [COLLEAGUE]);
const deleted = () => db.query("delete from users where id = $1", [COLLEAGUE]);
const onlyAdmins = () => db.query("insert into team_settings (mail_account_id, send_by) values ($1, 'admin') on conflict (mail_account_id) do update set send_by = 'admin'", [ACCOUNT]);
const LOST: [string, () => Promise<unknown>][] = [["became a viewer", demote], ["was removed", remove], ["deleted their account", deleted], ["is a member where now only admins send", onlyAdmins]];

/** Paused and switched on again by this person. */
async function switchOn(id: string, userId: string | null) {
  await setSequenceStatus(db, ACCOUNT, id, "paused", userId);
  await setSequenceStatus(db, ACCOUNT, id, "active", userId);
}
/** The lead is in it, and the colleague is the one who switched it on. */
async function colleaguesSequence() {
  const made = await leadInSequence(db);
  await switchOn(made.sequenceId, COLLEAGUE);
  return made;
}
const pausedWith = async (id: string) => expect(await getSequence(db, ACCOUNT, id)).toMatchObject({ status: "paused", pausedReason: expect.stringContaining("may no longer send") });

describe("the person behind a sequence", () => {
  it("while they may send, it goes out", async () => {
    await colleaguesSequence();
    await due(db);
    await run(db);
    expect(await wentOut(db)).toHaveLength(1);
  });

  it.each(LOST)("%s before a step: nothing is written, and the sequence is paused", async (_what, lose) => {
    const { sequenceId } = await colleaguesSequence();
    await due(db);
    await lose();
    await run(db);
    expect(await wentOut(db)).toEqual([]);
    expect(await draftsLeft(db)).toEqual([]);
    expect(await sends(db)).toEqual([]);
    expect(await enrollment(db)).toMatchObject({ status: "active" }); // they wait for somebody who may
    await pausedWith(sequenceId);
  });

  it.each(LOST)("%s between the draft and the send: it does not go out, and the draft goes again", async (_what, lose) => {
    const { sequenceId } = await colleaguesSequence();
    await due(db);
    let once = true;
    await run(db, patched((mail) => ({ saveDraft: async (input) => { const saved = await mail.saveDraft(input); if (once) { once = false; await lose(); } return saved; } })));
    expect(once).toBe(false);
    expect(await wentOut(db)).toEqual([]);
    expect(await draftsLeft(db)).toEqual([]);
    await pausedWith(sequenceId);
  });

  it("an admin who switches it on again answers for it from then on", async () => {
    const { sequenceId } = await colleaguesSequence();
    await due(db);
    await remove();
    await run(db);
    await setSequenceStatus(db, ACCOUNT, sequenceId, "active", "user_test");
    expect(await getSequence(db, ACCOUNT, sequenceId)).toMatchObject({ pausedReason: null });
    await run(db);
    expect(await wentOut(db)).toHaveLength(1);
  });

  it("whoever put somebody in must also still be allowed, not only who switched it on", async () => {
    const { sequenceId, contactId, leadId, enrollmentId } = await leadInSequence(db);
    await db.query("delete from sequence_enrollments where id = $1", [enrollmentId]);
    await enrollPeople(db, ACCOUNT, sequenceId, [{ contactId, leadId }], { userId: COLLEAGUE });
    await due(db);
    await demote();
    await run(db);
    expect(await wentOut(db)).toEqual([]);
    await pausedWith(sequenceId);
  });

  it("whoever changed its words last answers for them", async () => {
    const { sequenceId } = await leadInSequence(db);
    await updateSequence(db, ACCOUNT, sequenceId, SEQUENCE, COLLEAGUE);
    await due(db);
    await demote();
    await run(db);
    expect(await wentOut(db)).toEqual([]);
    await pausedWith(sequenceId);
  });

  it("people a lead rule put in follow the person who switched the sequence on", async () => {
    await leadRule(db);
    const sequenceId = await startSequence(db, { enrollRuleId: "rule_leads" });
    await switchOn(sequenceId, COLLEAGUE);
    await leadMail(db);
    await run(db);
    expect(await enrollment(db)).toMatchObject({ status: "active", started_by: null });
    await due(db);
    await onlyAdmins();
    await run(db);
    expect(await wentOut(db)).toEqual([]);
    await pausedWith(sequenceId);
  });

  it("nobody at all is not somebody who may send", async () => {
    const { sequenceId } = await leadInSequence(db);
    await switchOn(sequenceId, null);
    await due(db);
    await run(db);
    expect(await wentOut(db)).toEqual([]);
    await pausedWith(sequenceId);
  });
});
