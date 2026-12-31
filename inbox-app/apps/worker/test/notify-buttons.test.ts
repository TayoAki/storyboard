import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  approveAction, createChannel, decideFromButton, getDecisionDetail, linkChat, newEncryptionKey, renewLinkCode, runUntilEmpty, saveNotifySettings, setNotifyFetch, updateChannel, type Db,
} from "@app/db";
import { ACCOUNT, actionsFor, addRule, decisionFor, deliver, engineFor, fakePlanner, handlersFor, OWNER, reset, sent, setupDb } from "./harness";

/** Approve and Reject from Telegram. Telegram itself is stubbed. */
const TOKEN = ["123456789", "AAFabcdefghijklmnopqrstuvwxyz0123456"].join(":");
const CHAT = "777";
let calls: { url: string; body: any }[] = [];

let db: Db;
let channel: string;
beforeAll(async () => { db = await setupDb(); });
afterEach(() => { setNotifyFetch(null); vi.unstubAllEnvs(); });
afterAll(() => db.close());

const drain = () => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner())), { backoffSeconds: 0 });

async function linkedBot(accountId = ACCOUNT, userId = "user_test", chatId = CHAT): Promise<string> {
  const made = await createChannel(db, accountId, { kind: "telegram", name: "Phone", secret: TOKEN, userId });
  if (!made.ok) throw new Error(made.error);
  await linkChat(db, made.id, { chatId, chatType: "private", chatLabel: "@me", text: made.code! });
  await drain(); // registers the callback
  await saveNotifySettings(db, accountId, { quiet: { on: false, start: "22:00", end: "07:00" }, reviewChannelId: made.id, reviewKinds: ["send", "draft", "change"], reviewBundleMinutes: 0 });
  return made.id;
}

beforeEach(async () => {
  await reset(db);
  vi.stubEnv("APP_ENCRYPTION_KEY", newEncryptionKey());
  vi.stubEnv("APP_URL", "https://inbox.example.com");
  calls = [];
  setNotifyFetch(async (url, init) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    return Response.json({ ok: true, result: { message_id: 42, username: "my_bot" } });
  });
  channel = await linkedBot();
  calls = [];
});

/** An email whose reply is held for approval. Returns the action and the two buttons Telegram got. */
async function heldReply(body = "Thanks, we will call you.", extra: Record<string, unknown> = {}) {
  await addRule(db, { name: "Answer", conditions: { from: "dana@acme.test" }, trustLevel: "suggest", actions: [{ type: "reply", params: { body }, ...extra }] });
  const messageId = await deliver(db, { from: "dana@acme.test", subject: "Can you call?", body: "The private text" });
  await drain();
  const [action] = await actionsFor(db, messageId);
  const message = calls.find((call) => call.url.endsWith("/sendMessage"))!.body;
  const keys = (message.reply_markup?.inline_keyboard ?? []).flat();
  const find = (text: string) => keys.find((key: any) => key.text === text)?.callback_data as string;
  return { messageId, action, message, approve: find("Approve"), reject: find("Reject") };
}
const press = (data: string, over: Partial<{ channelId: string; chatId: string; fromId: string }> = {}) => decideFromButton(db, { channelId: channel, chatId: CHAT, fromId: CHAT, data, ...over });
const statusOf = async (id: string) => (await db.query("select status from actions_log where id = $1", [id]))[0].status;
const events = () => db.query("select kind, actor, detail from action_events order by id");

describe("Approve and Reject in Telegram", () => {
  it("show the exact recipient, subject and text, and approving sends exactly that", async () => {
    const held = await heldReply("Thanks <b>Dana</b>,\n\nwe will call you.");
    expect(held.message.text).toContain("To: <code>dana@acme.test</code>\nSubject: <code>Re: Can you call?</code>\n<pre>Thanks &lt;b&gt;Dana&lt;/b&gt;,\n\nwe will call you.</pre>");
    expect(held.message.text).not.toContain("The private text");
    expect(await press(held.approve)).toEqual({ done: true, text: "Approved from Telegram." });
    await drain();
    expect(await sent(db)).toMatchObject([{ to_email: "dana@acme.test", subject: "Re: Can you call?", body: "Thanks <b>Dana</b>,\n\nwe will call you." }]);
    expect(await statusOf(held.action.id)).toBe("applied");
    // On record as the person who linked the chat, from Telegram.
    expect(await events()).toEqual([{ kind: "approved", actor: `${OWNER} (from Telegram)`, detail: { via: "telegram", channelId: channel } }]);
    const detail = await getDecisionDetail(db, ACCOUNT, (await decisionFor(db, held.messageId)).id);
    expect(detail!.events[0]).toMatchObject({ kind: "approved", actor: `${OWNER} (from Telegram)` });
    // The message loses its buttons and says what was decided.
    const edit = calls.find((call) => call.url.endsWith("/editMessageText"))!.body;
    expect(edit).toMatchObject({ chat_id: CHAT, message_id: 42 });
    expect(edit.text).toContain("Approved from Telegram.");
    expect(JSON.stringify(edit.reply_markup ?? {})).not.toContain("callback_data");
  });

  it("rejecting means it never runs", async () => {
    const held = await heldReply();
    expect(await press(held.reject)).toMatchObject({ done: true });
    await drain();
    expect(await statusOf(held.action.id)).toBe("rejected");
    expect(await sent(db)).toHaveLength(0);
    expect(await press(held.approve)).toEqual({ done: false, text: "Rejected from Telegram. It will not run." }); // one use for both buttons
    expect(await statusOf(held.action.id)).toBe("rejected");
  });

  it("a replayed press does nothing, also when both arrive at once", async () => {
    const held = await heldReply();
    const answers = await Promise.all([press(held.approve), press(held.approve), press(held.approve)]);
    expect(answers.filter((answer) => answer.done)).toHaveLength(1);
    await drain();
    expect(await press(held.approve)).toMatchObject({ done: false });
    await drain();
    expect(await sent(db)).toHaveLength(1);
    expect(await events()).toHaveLength(1);
  });

  it("an expired, invented or altered button does nothing", async () => {
    const held = await heldReply();
    for (const data of ["", "a:", "approve", `a:${"x".repeat(22)}`, held.approve.slice(0, -1), `${held.approve}x`, held.approve.replace("a:", "b:"), `a:${held.action.id}`]) expect((await press(data)).done, data).toBe(false);
    await db.query("update notify_button_tokens set expires_at = now() - interval '1 second'");
    expect(await press(held.approve)).toEqual({ done: false, text: "That button has expired. Open the review page instead." });
    expect(await statusOf(held.action.id)).toBe("awaiting_approval");
    expect(await events()).toEqual([]);
  });

  it("a button from another chat, person or channel does nothing", async () => {
    const held = await heldReply();
    await db.query("insert into users (id, email) values ('u2', 'b@b.test')");
    await db.query("insert into mail_accounts (id, user_id, provider, email) values ('acct_2', 'u2', 'sandbox', 'b@b.test')");
    const theirs = await linkedBot("acct_2", "u2", "888");
    for (const over of [{ chatId: "888", fromId: "888" }, { fromId: "888" }, { channelId: theirs }, { channelId: theirs, chatId: "888", fromId: "888" }]) {
      expect(await press(held.approve, over)).toEqual({ done: false, text: "That button does not work here." });
    }
    // Even a token row pointing at another mailbox's action is refused.
    await db.query("update notify_button_tokens set channel_id = $1, chat_id = '888', mail_account_id = 'acct_2'", [theirs]);
    expect((await press(held.approve, { channelId: theirs, chatId: "888", fromId: "888" })).done).toBe(false);
    expect(await statusOf(held.action.id)).toBe("awaiting_approval");
  });

  it("stops working when another chat is linked, or the person no longer has the mailbox", async () => {
    const held = await heldReply();
    await db.query("delete from mailbox_members where user_id = 'user_test'");
    expect((await press(held.approve)).done).toBe(false);
    await db.query("insert into mailbox_members (user_id, mailbox_id) values ('user_test', $1)", [ACCOUNT]);
    const next = await renewLinkCode(db, ACCOUNT, channel, "user_test");
    await linkChat(db, channel, { chatId: "999", chatType: "private", chatLabel: "New phone", text: next.ok ? next.code : "" });
    expect((await press(held.approve)).done).toBe(false);
    expect(await statusOf(held.action.id)).toBe("awaiting_approval");
  });

  it("refuses when the text has changed since it was shown, or it was decided in the app", async () => {
    const held = await heldReply();
    await db.query("update actions_log set params = '{\"body\":\"Something else\"}' where id = $1", [held.action.id]);
    expect(await press(held.approve)).toMatchObject({ done: false, text: expect.stringContaining("has changed") });
    await db.query("update actions_log set params = $2 where id = $1", [held.action.id, JSON.stringify(held.action.params)]);
    await approveAction(db, held.action.id);
    expect(await press(held.reject)).toEqual({ done: false, text: "This was already approved, so it cannot be rejected." });
    await drain();
    expect(await sent(db)).toHaveLength(1);
  });

  it("offers no Approve for what cannot be shown in full: a forward, a long text, hidden characters", async () => {
    await addRule(db, { name: "Books", conditions: { subject: "invoice" }, trustLevel: "suggest", actions: [{ type: "forward", params: { to: "books@mine.test" } }] });
    await deliver(db, { from: "x@y.test", subject: "Invoice", body: "x" });
    await drain();
    const message = calls.find((call) => call.url.endsWith("/sendMessage"))!.body;
    expect(message.reply_markup.inline_keyboard.flat().map((key: any) => key.text)).toEqual(["Reject", "Open the review page"]);
    expect(message.text).toContain("can only be approved on the review page");
    calls = [];
    const long = await heldReply(`Hello ${"x".repeat(5000)}`);
    expect(long.approve).toBeUndefined();
    // Turning Reject into Approve does not help.
    expect(await press(long.reject.replace("r:", "a:"))).toEqual({ done: false, text: "This one can only be approved on the review page." });
    expect(await statusOf(long.action.id)).toBe("awaiting_approval");
  });

  it("keeps the delay of a delayed action", async () => {
    const held = await heldReply("Later", { delayMinutes: 60 });
    expect(held.message.text).toContain("wait the time set in the rule");
    expect((await press(held.approve)).text).toContain("runs after the delay");
    await drain();
    expect(await statusOf(held.action.id)).toBe("scheduled");
  });

  it("stores only a fingerprint of the token, and sends no buttons when Telegram cannot call back", async () => {
    const held = await heldReply();
    const everything = JSON.stringify([await db.query("select * from notify_button_tokens"), await db.query("select * from notifications"), await db.query("select * from notify_messages"), await db.query("select * from jobs")]);
    expect(everything).not.toContain(held.approve.slice(2));
    calls = [];
    vi.stubEnv("APP_URL", "http://localhost:3000");
    await updateChannel(db, ACCOUNT, channel, { name: "Still here" });
    await deliver(db, { from: "dana@acme.test", subject: "Again", body: "x" });
    await drain();
    const message = calls.find((call) => call.url.endsWith("/sendMessage"))!.body;
    expect(JSON.stringify(message)).not.toContain("callback_data");
  });
});
