import {
  acceptInvitation, addApprovalRule, approveAction, bulkDecide, changeConversation, changeRole, createApiKey, createChannel, createInvitation, decideFromButton, ensureConversation, exportAccountData, fillSampleTeam, getAccount,
  getTeamConversation, handOver, leaveTeam, linkChat, listInvitations, listMembers, listRoutedItems, listTeamEvents, memberAccess, newEncryptionKey, pingPresence, readInvitation, removeMember, requestMailboxOps, requestSaveDraft, requestSendDraft,
  revokeInvitation, runUntilEmpty, saveNotifySettings, saveTeamSettings, setNotifyFetch, transferOwnership, verifyApiKey, whoIsHere, withActor, type Actor, type Db,
} from "@app/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT, actionsFor, addRule, deliver, engineFor, fakePlanner, handlersFor, mailbox, OWNER, reset, sent, setupDb } from "./harness";

let db: Db;
let owner: Actor;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => { await reset(db); owner = (await memberAccess(db, "user_test", ACCOUNT))!; });
afterEach(() => { setNotifyFetch(null); vi.unstubAllEnvs(); });
afterAll(() => db.close());

const drain = () => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner())), { backoffSeconds: 0 });
/** Someone in the team with this role. */
async function person(name: string, role = "member"): Promise<Actor> {
  await db.query("insert into users (id, email, name) values ($1, $2, $3) on conflict do nothing", [`u_${name}`, `${name}@team.test`, name]);
  await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ($1, $2, $3) on conflict (user_id, mailbox_id) do update set role = excluded.role", [`u_${name}`, ACCOUNT, role]);
  return (await memberAccess(db, `u_${name}`, ACCOUNT))!;
}
const user = (actor: Actor) => ({ id: actor.userId, email: actor.email, name: actor.name });
const roleOf = async (id: string) => (await memberAccess(db, id, ACCOUNT))?.role ?? null;
/** A draft in the mailbox, with a send of it that `by` scheduled for later. */
async function scheduledSend(by: Actor, inMs = 60_000) {
  return withActor(by, async () => {
    const saved = await requestSaveDraft(db, { accountId: ACCOUNT, draft: { to: ["dana@acme.test"], subject: "Offer", body: "Here it is." } });
    if (!saved.ok) throw new Error(saved.error);
    await withActor(null, drain);
    const [batch] = await db.query("select draft_id from mailbox_batches where id = $1", [saved.batchId]);
    const send = await requestSendDraft(db, { accountId: ACCOUNT, draftId: batch.draft_id, sendAfter: new Date(Date.now() + inMs) });
    if (!send.ok) throw new Error(send.error);
    return { sendId: send.sendId, draftId: batch.draft_id as string };
  });
}
const makeDue = () => db.query("update jobs set run_at = now() where status = 'queued'");
const batch = async (id: string) => (await db.query("select status, error, draft_input from mailbox_batches where id = $1", [id]))[0];
async function delayedReply() {
  await addRule(db, { name: "Later", conditions: { from: "dana@acme.test" }, trustLevel: "suggest", actions: [{ type: "reply", params: { body: "Thanks." }, delayMinutes: 60 }] });
  const id = await deliver(db, { from: "dana@acme.test", subject: "Hello", body: "Hi" });
  await drain();
  return (await actionsFor(db, id))[0].id as string;
}

describe("what someone had in progress when they lose access", () => {
  const ways: [string, (who: Actor) => Promise<unknown>][] = [
    ["removed", (who) => removeMember(db, owner, who.userId)],
    ["leaving", (who) => leaveTeam(db, who)],
    ["made a viewer", (who) => changeRole(db, owner, who.userId, "viewer")],
    ["their user deleted", (who) => db.query("delete from users where id = $1", [who.userId])],
  ];
  for (const [how, go] of ways) {
    it(`${how}: scheduled email is not sent, and what they approved goes back to the queue`, async () => {
      const noor = await person("noor");
      const { sendId, draftId } = await scheduledSend(noor);
      const actionId = await delayedReply();
      await bulkDecide(db, ACCOUNT, [{ id: actionId, decision: "approve" }], { actor: noor });
      expect((await db.query("select status from actions_log where id = $1", [actionId]))[0].status).toBe("scheduled");

      await go(noor);
      await db.query("update actions_log set run_at = now() - interval '1 minute' where run_at is not null");
      await makeDue();
      await drain();
      expect(await sent(db)).toEqual([]);
      expect(await batch(sendId)).toMatchObject({ status: "cancelled", error: expect.stringMatching(/no longer works in this mailbox/) });
      expect((await db.query("select 1 from sandbox_messages where id = $1 and kind = 'draft'", [draftId])).length).toBe(1); // the draft stays
      expect((await db.query("select status, run_at, asked from actions_log where id = $1", [actionId]))[0]).toEqual({ status: "awaiting_approval", run_at: null, asked: true });

      // Someone else can approve it afterwards, and then it runs once.
      expect(await bulkDecide(db, ACCOUNT, [{ id: actionId, decision: "approve" }], { actor: owner })).toMatchObject([{ outcome: "approved" }]);
      await db.query("update actions_log set run_at = now() - interval '1 minute' where id = $1", [actionId]);
      await makeDue();
      await drain();
      expect(await sent(db)).toHaveLength(1);
    });
  }

  it("an approval that has not been picked up yet is withdrawn too, and can be given again", async () => {
    const noor = await person("noor");
    await addRule(db, { name: "Now", conditions: { from: "dana@acme.test" }, trustLevel: "suggest", actions: [{ type: "reply", params: { body: "Thanks." } }] });
    const id = await deliver(db, { from: "dana@acme.test", subject: "Hello", body: "Hi" });
    await drain();
    const [action] = await actionsFor(db, id);
    await approveAction(db, action.id, {}, { actor: noor });
    await removeMember(db, owner, noor.userId);
    await drain();
    expect(await sent(db)).toEqual([]);
    await approveAction(db, action.id, {}, { actor: owner });
    await drain();
    expect(await sent(db)).toHaveLength(1);
  });

  it("queued changes and drafts of theirs do nothing, while the owner's still run", async () => {
    const noor = await person("noor");
    const [theirs, mine] = [await deliver(db, { from: "a@b.test", subject: "One", body: "1" }), await deliver(db, { from: "a@b.test", subject: "Two", body: "2" })];
    await drain();
    const ops = await withActor(noor, () => requestMailboxOps(db, { accountId: ACCOUNT, ops: [{ op: "archive", messageId: theirs }] }));
    const draft = await withActor(noor, () => requestSaveDraft(db, { accountId: ACCOUNT, draft: { to: ["x@y.test"], subject: "S", body: "Private text" } }));
    await withActor(owner, () => requestMailboxOps(db, { accountId: ACCOUNT, ops: [{ op: "archive", messageId: mine }] }));
    await removeMember(db, owner, noor.userId);
    await drain();
    expect([(await mailbox(db, theirs))!.archived, (await mailbox(db, mine))!.archived]).toEqual([false, true]);
    expect(await batch((ops as { batchId: string }).batchId)).toMatchObject({ status: "done" });
    expect(await batch((draft as { batchId: string }).batchId)).toMatchObject({ status: "failed", draft_input: null });
    expect(await db.query("select 1 from sandbox_messages where kind = 'draft'")).toHaveLength(0);
  });

  it("the worker looks again just before sending: a request that slipped in, or a team that no longer lets members send", async () => {
    const noor = await person("noor");
    const { sendId } = await scheduledSend(noor);
    await saveTeamSettings(db, ACCOUNT, { name: null, policy: { send: "admin", rules: "member", replies: "member" } });
    await makeDue();
    await drain();
    expect(await sent(db)).toEqual([]);
    expect(await batch(sendId)).toMatchObject({ status: "cancelled" });

    await removeMember(db, owner, noor.userId);
    await db.query("update mailbox_batches set status = 'queued', finished_at = null where id = $1", [sendId]); // written after the removal
    await db.query("update jobs set status = 'queued', run_at = now() where key like '%' || $1", [sendId]);
    await drain();
    expect(await sent(db)).toEqual([]);
  });

  it("what the app itself queued is not affected by any of this", async () => {
    const saved = await requestSaveDraft(db, { accountId: ACCOUNT, draft: { to: ["dana@acme.test"], subject: "S", body: "B" } });
    await drain();
    expect(await batch((saved as { batchId: string }).batchId)).toMatchObject({ status: "done" });
  });

  it("keys, conversations and invitations: revoked, handed over, withdrawn; and the log says what stopped", async () => {
    const noor = await person("noor", "admin");
    const tomas = await person("tomas");
    const { token } = await withActor(noor, () => createApiKey(db, ACCOUNT, { name: "K", scopes: ["read"] }));
    const invitation = await createInvitation(db, noor, { role: "member" });
    const id = await deliver(db, { from: "a@b.test", subject: "One", body: "1", threadId: "t1" });
    await ensureConversation(db, (await getAccount(db, ACCOUNT))!, "t1");
    await changeConversation(db, ACCOUNT, "t1", { assigneeId: noor.userId });
    expect(id).toBeTruthy();
    expect(await removeMember(db, owner, noor.userId, tomas.userId)).toEqual({ ok: true });
    expect((await verifyApiKey(db, token)).ok).toBe(false);
    expect((await getTeamConversation(db, ACCOUNT, "t1"))!.assigneeId).toBe(tomas.userId);
    expect((await listInvitations(db, ACCOUNT))[0]!.state).toBe("revoked");
    expect(await acceptInvitation(db, (invitation as { token: string }).token, { id: "u_x", email: "x@x.test", name: null })).toMatchObject({ ok: false });
    const { events } = await listTeamEvents(db, ACCOUNT, { group: "people" });
    expect(events[0]).toMatchObject({ kind: "work_stopped", subjectName: "noor", detail: { keys: 1, invitations: 1 } });
  });
});

describe("Telegram buttons", () => {
  const TOKEN = ["123456789", "AAFabcdefghijklmnopqrstuvwxyz0123456"].join(":");
  async function heldFor(who: Actor) {
    vi.stubEnv("APP_ENCRYPTION_KEY", newEncryptionKey());
    vi.stubEnv("APP_URL", "https://inbox.example.com");
    const calls: any[] = [];
    setNotifyFetch(async (url, init) => { calls.push({ url, body: JSON.parse(String(init.body)) }); return Response.json({ ok: true, result: { message_id: 42, username: "my_bot" } }); });
    const made = await createChannel(db, ACCOUNT, { kind: "telegram", name: "Phone", secret: TOKEN, userId: who.userId });
    if (!made.ok) throw new Error(made.error);
    await linkChat(db, made.id, { chatId: "777", chatType: "private", chatLabel: "@x", text: made.code! });
    await drain();
    await saveNotifySettings(db, ACCOUNT, { quiet: { on: false, start: "22:00", end: "07:00" }, reviewChannelId: made.id, reviewKinds: ["send", "draft", "change"], reviewBundleMinutes: 0 });
    await addRule(db, { name: "Answer", conditions: { from: "dana@acme.test" }, trustLevel: "suggest", actions: [{ type: "reply", params: { body: "Thanks." } }] });
    const id = await deliver(db, { from: "dana@acme.test", subject: "Call?", body: "Hi" });
    await drain();
    const keys = calls.find((call) => call.url.endsWith("/sendMessage"))!.body.reply_markup.inline_keyboard.flat();
    const [action] = await actionsFor(db, id);
    return { actionId: action.id as string, channel: made.id, press: (text: string) => decideFromButton(db, { channelId: made.id, chatId: "777", fromId: "777", data: keys.find((key: any) => key.text === text).callback_data }) };
  }
  const status = async (id: string) => (await db.query("select status from actions_log where id = $1", [id]))[0].status;

  it("follow the role the person has now, not the one they linked the chat with", async () => {
    const noor = await person("noor");
    const held = await heldFor(noor);
    await changeRole(db, owner, noor.userId, "viewer");
    for (const button of ["Approve", "Reject"]) expect(await held.press(button)).toEqual({ done: false, text: "Your role in this mailbox does not let you approve or reject." });
    expect(await status(held.actionId)).toBe("awaiting_approval");
    await changeRole(db, owner, noor.userId, "member");
    expect((await held.press("Approve")).done).toBe(true);
    expect(await db.query("select user_id, via from team_approvals")).toEqual([{ user_id: noor.userId, via: "telegram" }]);
  });

  it("obey who has to approve and how many, and a chat of someone who left gets nothing more", async () => {
    const noor = await person("noor");
    const held = await heldFor(noor);
    await withActor(owner, () => addApprovalRule(db, ACCOUNT, { ruleId: null, covers: "sends", approverId: owner.userId, approverRole: "admin", needed: 1 }));
    expect(await held.press("Approve")).toEqual({ done: false, text: `This has to be approved by ${OWNER}.` });
    await db.query("update team_approval_rules set approver_id = null, approver_role = 'member', needed = 2");
    expect((await held.press("Approve")).text).toMatch(/One more person/);
    expect(await status(held.actionId)).toBe("awaiting_approval");
    expect((await listRoutedItems(db, ACCOUNT, owner))[0]).toMatchObject({ waitsFor: "two members", yours: true, given: [{ name: "noor" }] });
    await removeMember(db, owner, noor.userId);
    expect(await db.query("select status, chat_id, linked_user_id from notify_channels")).toEqual([{ status: "paused", chat_id: null, linked_user_id: null }]);
    // The first approval left with the person, so one more is not enough.
    expect(await bulkDecide(db, ACCOUNT, [{ id: held.actionId, decision: "approve" }], { actor: owner })).toMatchObject([{ outcome: "needs_second" }]);
  });

  it("an approval nobody is named for is refused once someone has to approve", async () => {
    await withActor(owner, () => addApprovalRule(db, ACCOUNT, { ruleId: null, covers: "all", approverId: owner.userId, approverRole: "admin", needed: 1 }));
    const actionId = await delayedReply();
    expect(await bulkDecide(db, ACCOUNT, [{ id: actionId, decision: "approve" }])).toMatchObject([{ ok: false, outcome: "not_allowed" }]);
    await expect(approveAction(db, actionId)).rejects.toThrow(/has to be approved by/);
  });
});

describe("people and roles", () => {
  it("nobody can touch the owner, raise themselves, or act on a stale role", async () => {
    const noor = await person("noor", "admin");
    const imke = await person("imke");
    expect(await changeRole(db, noor, owner.userId, "viewer")).toMatchObject({ ok: false, code: "not_allowed" });
    expect(await removeMember(db, noor, owner.userId)).toMatchObject({ ok: false, code: "not_allowed" });
    expect(await changeRole(db, noor, noor.userId, "owner")).toMatchObject({ ok: false });
    expect(await changeRole(db, imke, imke.userId, "admin")).toMatchObject({ ok: false, code: "not_allowed" });
    expect(await transferOwnership(db, noor, noor.userId)).toMatchObject({ ok: false, code: "not_allowed" });
    expect(await leaveTeam(db, owner)).toMatchObject({ ok: false, code: "not_allowed" });
    // `noor` still says "admin", the database no longer does.
    await changeRole(db, owner, noor.userId, "member");
    expect(await removeMember(db, noor, imke.userId)).toMatchObject({ ok: false, code: "not_allowed" });
    await expect(db.query("insert into users (id, email) values ('u9', 'u9@t.test')").then(() => db.query("insert into mailbox_members (user_id, mailbox_id, role) values ('u9', $1, 'owner')", [ACCOUNT]))).rejects.toMatchObject({ code: "23505" });
    await expect(db.query("update mailbox_members set role = 'boss' where user_id = $1", [imke.userId])).rejects.toMatchObject({ code: "23514" });
    await db.query("insert into mailbox_members (user_id, mailbox_id) values ('u9', $1)", [ACCOUNT]);
    expect(await roleOf("u9")).toBe("viewer"); // forgetting to say a role gives the least
  });

  it("two admins removing each other at the same moment: one wins, the other is refused", async () => {
    for (let round = 0; round < 5; round++) {
      const [a, b] = [await person("a", "admin"), await person("b", "admin")];
      const results = await Promise.all([removeMember(db, a, b.userId), removeMember(db, b, a.userId)]);
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect((await listMembers(db, ACCOUNT)).filter((member) => ["u_a", "u_b"].includes(member.id))).toHaveLength(1);
    }
  });

  it("handing over ownership moves both records of it, once", async () => {
    const noor = await person("noor", "admin");
    const petra = await person("petra", "viewer");
    expect(await transferOwnership(db, owner, petra.userId)).toMatchObject({ ok: false, code: "invalid" });
    const both = await Promise.all([transferOwnership(db, owner, noor.userId), transferOwnership(db, owner, noor.userId)]);
    expect(both.filter((result) => result.ok)).toHaveLength(1);
    expect([await roleOf(noor.userId), await roleOf(owner.userId)]).toEqual(["owner", "admin"]);
    expect((await getAccount(db, ACCOUNT))!.user_id).toBe(noor.userId);
    // The earlier owner's user can now go without taking the mailbox along.
    await db.query("delete from users where id = $1", [owner.userId]);
    expect(await getAccount(db, ACCOUNT)).not.toBeNull();
    expect(await handOver(db, noor, { from: "nobody", to: noor.userId })).toMatchObject({ ok: false, code: "not_found" });
  });
});

describe("invitations", () => {
  const stranger = async (name: string) => { await db.query("insert into users (id, email) values ($1, $2)", [`u_${name}`, `${name}@new.test`]); return { id: `u_${name}`, email: `${name}@new.test`, name: null }; };
  const invite = async (input: Partial<Parameters<typeof createInvitation>[2]> = {}, by = owner) => {
    const made = await createInvitation(db, by, { role: "member", ...input });
    if (!made.ok) throw new Error(made.error);
    return made;
  };

  it("let in one person with the role given, and only their fingerprint is stored", async () => {
    const { token } = await invite({ role: "viewer", note: "Welcome" });
    expect(JSON.stringify(await db.query("select * from team_invitations"))).not.toContain(token);
    expect(JSON.stringify(await exportAccountData(db, ACCOUNT))).not.toContain((await db.query("select token_hash from team_invitations"))[0].token_hash);
    const [ana, ben] = [await stranger("ana"), await stranger("ben")];
    expect(await readInvitation(db, token, ana)).toMatchObject({ ok: true, role: "viewer", from: OWNER, already: false });
    const results = await Promise.all([acceptInvitation(db, token, ana), acceptInvitation(db, token, ben)]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect((await listMembers(db, ACCOUNT)).map((member) => member.role)).toEqual(["owner", "viewer"]);
    expect(await acceptInvitation(db, token, ben)).toMatchObject({ ok: false, code: "not_found" });
  });

  it("stop working when expired, withdrawn, for another address, or when their maker can no longer invite", async () => {
    const ana = await stranger("ana");
    const gone = { ok: false, reason: "gone" };
    const expired = await invite();
    await db.query("update team_invitations set expires_at = now() where id = $1", [expired.id]);
    expect(await readInvitation(db, expired.token, ana)).toEqual(gone);
    const withdrawn = await invite();
    expect((await revokeInvitation(db, owner, withdrawn.id)).ok).toBe(true);
    expect(await readInvitation(db, withdrawn.token, ana)).toEqual(gone);
    for (const token of ["", "x", "A".repeat(43), "' or 1=1 --"]) expect(await readInvitation(db, token, ana)).toEqual(gone);

    const bound = await invite({ email: " Ben@New.test " });
    expect(await readInvitation(db, bound.token, ana)).toEqual({ ok: false, reason: "other_address" });
    expect(await acceptInvitation(db, bound.token, ana)).toMatchObject({ ok: false, code: "not_allowed" });
    expect((await acceptInvitation(db, bound.token, await stranger("ben"))).ok).toBe(true);

    const noor = await person("noor", "admin");
    const theirs = await invite({ role: "admin" }, noor);
    await db.query("alter table mailbox_members disable trigger mailbox_members_lost"); // even if the clean-up had not run
    await db.query("update mailbox_members set role = 'member' where user_id = $1", [noor.userId]);
    await db.query("alter table mailbox_members enable trigger mailbox_members_lost");
    expect(await acceptInvitation(db, theirs.token, ana)).toMatchObject({ ok: false, code: "not_found" });
    expect(await createInvitation(db, noor, { role: "viewer" })).toMatchObject({ ok: false, code: "not_allowed" });
    expect(await createInvitation(db, owner, { role: "owner" })).toMatchObject({ ok: false, code: "invalid" });
  });

  it("do not change the role of someone who is already in, and stay unused", async () => {
    const petra = await person("petra", "viewer");
    const { token, id } = await invite({ role: "admin" });
    expect(await acceptInvitation(db, token, user(petra))).toMatchObject({ ok: false, code: "invalid" });
    expect(await roleOf(petra.userId)).toBe("viewer");
    expect((await listInvitations(db, ACCOUNT)).find((entry) => entry.id === id)!.state).toBe("open");
  });
});

describe("conversations", () => {
  it("new mail opens one again, a reply sets it to waiting, and older mail changes nothing", async () => {
    await deliver(db, { from: "dana@acme.test", subject: "Order", body: "One", threadId: "t1" });
    await drain();
    const account = (await getAccount(db, ACCOUNT))!;
    expect(await ensureConversation(db, account, "nowhere")).toBe(false);
    expect(await ensureConversation(db, account, "t1")).toBe(true);
    await withActor(owner, () => changeConversation(db, ACCOUNT, "t1", { status: "done" }));
    await db.query("update team_conversations set status_at = now() - interval '1 minute'");
    await deliver(db, { from: "dana@acme.test", subject: "Re: Order", body: "Two", threadId: "t1" });
    await drain();
    expect(await getTeamConversation(db, ACCOUNT, "t1")).toMatchObject({ status: "open", subject: "Order", who: "dana@acme.test" });
    const { events } = await listTeamEvents(db, ACCOUNT, { threadId: "t1" });
    expect(events[0]).toMatchObject({ kind: "status_changed", actorName: null, detail: { because: "new_mail" } });
    // Set by a person after that mail arrived: seeing the same mail again leaves it alone.
    await withActor(owner, () => changeConversation(db, ACCOUNT, "t1", { status: "done" }));
    await db.query("update jobs set status = 'queued'");
    await drain();
    expect((await getTeamConversation(db, ACCOUNT, "t1"))!.status).toBe("done");
  });

  it("cannot be assigned to a viewer or a stranger, and shows who is there only while they are", async () => {
    const petra = await person("petra", "viewer");
    const noor = await person("noor");
    await deliver(db, { from: "dana@acme.test", subject: "Order", body: "One", threadId: "t1" });
    await ensureConversation(db, (await getAccount(db, ACCOUNT))!, "t1");
    for (const id of [petra.userId, "u_stranger"]) expect(await changeConversation(db, ACCOUNT, "t1", { assigneeId: id })).toMatchObject({ ok: false, code: "invalid" });
    await pingPresence(db, ACCOUNT, "t1", noor.userId, "replying");
    expect(await pingPresence(db, ACCOUNT, "t1", owner.userId, "reading")).toMatchObject([{ name: "noor", doing: "replying" }]);
    await db.query("update team_presence set at = now() - interval '2 minutes' where user_id = $1", [noor.userId]);
    expect(await whoIsHere(db, ACCOUNT, "t1", owner.userId)).toEqual([]);
    await pingPresence(db, ACCOUNT, "t1", noor.userId, "replying");
    await pingPresence(db, ACCOUNT, "t1", noor.userId, null);
    expect(await whoIsHere(db, ACCOUNT, "t1", owner.userId)).toEqual([]);
  });
});

it("sample data fills a sandbox mailbox once, and never a real one", async () => {
  const account = (await getAccount(db, ACCOUNT))!;
  await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });
  expect(await fillSampleTeam(db, { ...account, provider: "composio" }, owner)).toMatchObject({ ok: false });
  expect(await fillSampleTeam(db, account, owner)).toMatchObject({ ok: true, people: 4 });
  expect(await fillSampleTeam(db, account, owner)).toMatchObject({ ok: false });
  expect((await listMembers(db, ACCOUNT)).map((member) => member.role)).toEqual(["owner", "admin", "member", "member", "viewer"]);
  expect((await listRoutedItems(db, ACCOUNT, owner)).filter((entry) => entry.given.length)).toHaveLength(1);
});
