import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bulkDecide, createChannel, exportAccountData, getChannel, linkChat, listChannels, listNotifications, newEncryptionKey, queueTest, removeChannel, renewLinkCode, requestFlush, runUntilEmpty, saveNotifySettings,
  setNotifyFetch, setRuleChannel, updateAccountSettings, updateChannel, type Db, type NotifySettings,
} from "@app/db";
import { tick } from "../src/features/notify";
import { ACCOUNT, actionsFor, addRule, deliver, engineFor, fakePlanner, handlersFor, reset, setupDb } from "./harness";

/** Slack and Telegram are stubbed everywhere here: no real account of either was used. */
const HOOK = ["https://hooks.slack.com/services", "T00000000", "B00000000", "abcdefghijklmnopqrstuvwx"].join("/");
const TOKEN = ["123456789", "AAFabcdefghijklmnopqrstuvwxyz0123456"].join(":");
type Call = { url: string; body: any };
let calls: Call[] = [];
let reply: (call: Call) => Response | Promise<Response>;
const ok = (call: Call) => (call.url.includes("api.telegram.org") ? Response.json({ ok: true, result: { message_id: 100 + calls.length, username: "my_inbox_bot" } }) : new Response("ok"));

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => {
  await reset(db);
  vi.stubEnv("APP_ENCRYPTION_KEY", newEncryptionKey());
  vi.stubEnv("APP_URL", "https://inbox.example.com");
  calls = [];
  reply = ok;
  setNotifyFetch(async (url, init) => {
    const call = { url, body: JSON.parse(String(init.body)) };
    calls.push(call);
    return reply(call);
  });
});
afterEach(() => { setNotifyFetch(null); vi.unstubAllEnvs(); });
afterAll(() => db.close());

const engine = () => engineFor(db, fakePlanner());
const drain = () => runUntilEmpty(db, handlersFor(engine()), { backoffSeconds: 0 });
/** Pretend the time of every waiting job and notification has come. */
const comeDue = async () => {
  await db.query("update notifications set send_after = now() - interval '1 second' where status = 'queued'");
  await db.query("update jobs set run_at = now() - interval '1 second' where status = 'queued' and type <> 'notify-tick'");
};
async function slack(name = "Mine"): Promise<string> {
  const made = await createChannel(db, ACCOUNT, { kind: "slack", name, secret: HOOK, userId: "user_test" });
  if (!made.ok) throw new Error(made.error);
  return made.id;
}
const notifyRule = (channelId: string, extra = {}) => addRule(db, { name: "Clients", conditions: { from: "dana@acme.test" }, actions: [{ type: "notify", params: { channelId } }], ...extra });
const email = (subject = "Offer", id?: string) => deliver(db, { from: "dana@acme.test", subject, body: "The secret text of the email", id });
const status = async () => (await listNotifications(db, ACCOUNT)).items.map((item) => item.status);
const settings = (patch: Partial<NotifySettings>) => saveNotifySettings(db, ACCOUNT, { quiet: { on: false, start: "22:00", end: "07:00" }, reviewChannelId: null, reviewKinds: ["send", "draft", "change"], reviewBundleMinutes: 0, ...patch });

describe("the notify action", () => {
  it("sends sender, subject and why, never the text, and only to the user's channel", async () => {
    await notifyRule(await slack());
    const id = await email("Offer <https://evil.test|x> <!channel>");
    await drain();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(HOOK);
    const sent = JSON.stringify(calls[0]!.body);
    expect(sent).toContain("dana@");
    expect(sent).toContain("Rule “Clients”. Matched the rule's fixed conditions");
    expect(sent).not.toContain("secret text");
    expect(calls[0]!.body.blocks.slice(0, -1).every((block: any) => block.text.type === "plain_text")).toBe(true);
    expect((await actionsFor(db, id))[0]).toMatchObject({ status: "applied", inverse: null });
    expect(await status()).toEqual(["sent"]);
  });

  it("never sends twice for one action, however often the action is run", async () => {
    await notifyRule(await slack());
    const id = await email();
    await drain();
    const [action] = await actionsFor(db, id);
    for (let again = 0; again < 3; again++) {
      await db.query("update actions_log set status = 'pending' where id = $1", [action.id]);
      await db.query("insert into jobs (type, key, payload) values ('execute-action', $1, $2)", [`again:${again}`, JSON.stringify({ actionId: action.id })]);
      await drain();
    }
    expect(calls).toHaveLength(1);
  });

  it("does not repeat a request that was interrupted or whose answer was lost", async () => {
    const channel = await slack();
    await notifyRule(channel);
    reply = () => { throw new TypeError("fetch failed"); };
    await email("Lost answer");
    await drain();
    expect(await status()).toEqual(["unknown"]);

    // A worker that died between marking the message and hearing back.
    reply = ok;
    calls = [];
    await email("Died");
    await runUntilEmpty(db, { ...handlersFor(engine()), "notify-flush": async () => {} }, { backoffSeconds: 0 });
    await db.query("insert into notify_messages (id, channel_id, mail_account_id, kind, items, status) values ('nm_dead', $1, $2, 'single', 1, 'sending')", [channel, ACCOUNT]);
    await db.query("update notifications set status = 'sending', message_id = 'nm_dead' where status = 'queued'");
    await requestFlush(db, ACCOUNT, channel);
    await drain();
    expect(calls).toHaveLength(0);
    expect(await status()).toEqual(["unknown", "unknown"]);
  });

  it("tries again after a clear refusal that may pass, and sends once", async () => {
    await notifyRule(await slack());
    let first = true;
    reply = (call) => { const answer = first ? new Response("", { status: 503 }) : ok(call); first = false; return answer; };
    await email();
    await drain();
    expect((await listNotifications(db, ACCOUNT)).items[0]).toMatchObject({ status: "queued", error: "Slack refused it (status 503)." });
    await comeDue();
    await drain();
    expect(calls).toHaveLength(2);
    expect(await status()).toEqual(["sent"]);
  });

  it("fails visibly when the channel is gone, belongs to someone else, or is missing", async () => {
    await db.query("insert into users (id, email) values ('u2', 'b@b.test')");
    await db.query("insert into mail_accounts (id, user_id, provider, email) values ('acct_2', 'u2', 'sandbox', 'b@b.test')");
    const theirs = await createChannel(db, "acct_2", { kind: "slack", name: "Theirs", secret: HOOK, userId: "u2" });
    await notifyRule(theirs.ok ? theirs.id : "");
    const id = await email();
    await drain();
    expect((await actionsFor(db, id))[0]).toMatchObject({ status: "failed", error: expect.stringContaining("no longer exists") });
    expect(calls).toHaveLength(0);
  });
});

describe("quiet hours, the hourly limit and pauses", () => {
  /** Quiet from an hour ago until an hour from now, in a zone far from UTC. */
  async function quietNow() {
    await updateAccountSettings(db, ACCOUNT, { timezone: "Asia/Tokyo" });
    const clock = (shift: number) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit" }).format(new Date(Date.now() + shift * 3_600_000));
    expect(await settings({ quiet: { on: true, start: clock(-1), end: clock(1) } })).toEqual({ ok: true });
  }

  it("holds in quiet hours and sends what was held as one message afterwards", async () => {
    const channel = await slack();
    await notifyRule(channel);
    await quietNow();
    await email("One");
    await email("Two");
    await drain();
    expect(calls).toHaveLength(0);
    expect((await listNotifications(db, ACCOUNT)).items.map((item) => item.holdReason)).toEqual(["Quiet hours", "Quiet hours"]);
    // Delivery is asked for again when they end.
    const [job] = await db.query("select run_at from jobs where type = 'notify-flush' and status = 'queued' order by run_at limit 1");
    expect(job.run_at.getTime() - Date.now()).toBeGreaterThan(55 * 60_000);
    expect(job.run_at.getTime() - Date.now()).toBeLessThanOrEqual(61 * 60_000);

    // A test is sent anyway.
    expect(await queueTest(db, ACCOUNT, channel)).toBe(true);
    await drain();
    expect(calls).toHaveLength(1);

    await settings({});
    await comeDue();
    await drain();
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(calls[1]!.body)).toContain("2 notifications from your inbox");
  });

  it("never sends more than the limit in an hour and bundles the rest into one message", async () => {
    const channel = await slack();
    await updateChannel(db, ACCOUNT, channel, { hourlyCap: 3 });
    await notifyRule(channel);
    for (let n = 0; n < 8; n++) {
      await email(`Mail ${n}`);
      await drain();
    }
    expect(calls).toHaveLength(3);
    expect((await listNotifications(db, ACCOUNT, { status: "queued" })).items.every((item) => item.holdReason === "Hourly limit reached")).toBe(true);
    await comeDue();
    await drain();
    expect(calls).toHaveLength(3); // still the same hour
    await db.query("update notify_messages set created_at = created_at - interval '1 hour'");
    await comeDue();
    await drain();
    expect(calls).toHaveLength(4);
    expect(JSON.stringify(calls[3]!.body)).toContain("5 notifications from your inbox");
    expect(await status()).toEqual(Array(8).fill("sent"));
  });

  it("pauses after five failures in a row, says why, keeps what arrives, and sends it after resuming", async () => {
    const channel = await slack();
    await notifyRule(channel);
    reply = () => new Response("no_service", { status: 404 });
    for (let n = 0; n < 7; n++) {
      await email(`Mail ${n}`);
      await drain();
    }
    expect(calls).toHaveLength(5);
    expect(await getChannel(db, ACCOUNT, channel)).toMatchObject({ status: "paused", pausedBy: "failures", pausedReason: "5 messages in a row did not get through. The last answer: Slack refused it (no_service)." });
    expect((await status()).sort()).toEqual(["failed", "failed", "failed", "failed", "failed", "queued", "queued"]);

    reply = ok;
    await db.query("update notifications set created_at = now() - interval '2 days' where content->>'subject' = 'Mail 5'");
    expect(await updateChannel(db, ACCOUNT, channel, { paused: false })).toEqual({ ok: true });
    await drain();
    expect(calls).toHaveLength(6);
    expect((await listNotifications(db, ACCOUNT, { status: "cancelled" })).items).toHaveLength(1); // too old to be news
    expect(await getChannel(db, ACCOUNT, channel)).toMatchObject({ status: "active", failures: 0, pausedReason: null });
  });

  it("waits as long as Slack asks, without counting it as a failure", async () => {
    const channel = await slack();
    await notifyRule(channel);
    reply = () => new Response("", { status: 429, headers: { "retry-after": "300" } });
    await email();
    await drain();
    const [item] = (await listNotifications(db, ACCOUNT)).items;
    expect(item!.status).toBe("queued");
    expect(item!.sendAfter.getTime() - Date.now()).toBeGreaterThan(280_000);
    expect((await getChannel(db, ACCOUNT, channel))!.failures).toBe(0);
  });

  it("pauses at once when the encryption key has changed", async () => {
    const channel = await slack();
    await notifyRule(channel);
    vi.stubEnv("APP_ENCRYPTION_KEY", newEncryptionKey());
    await email();
    await drain();
    expect(calls).toHaveLength(0);
    expect(await getChannel(db, ACCOUNT, channel)).toMatchObject({ status: "paused", pausedReason: "The saved address cannot be read with the server's current encryption key." });
  });
});

describe("things waiting for approval", () => {
  const held = (name: string, type: "archive" | "reply") => addRule(db, { name, conditions: { from: "dana@acme.test" }, trustLevel: "suggest", continueMatching: true, actions: [type === "reply" ? { type, params: { body: "Thanks!" } } : { type }] });

  it("announces each once, only the kinds asked for, and links to the review page", async () => {
    const channel = await slack();
    await held("Tidy", "archive");
    await held("Answer", "reply");
    await email("Before it was on");
    await drain();
    await settings({ reviewChannelId: channel, reviewKinds: ["send"] });
    await email("After");
    await drain();
    await tick(engine(), { accountId: ACCOUNT });
    await drain();
    expect(calls).toHaveLength(1);
    const text = JSON.stringify(calls[0]!.body);
    expect(text).toContain("Waiting for your approval: send a reply");
    expect(text).toContain("<https://inbox.example.com/review|Open the review page>");
    expect(text).not.toMatch(/Thanks!|"button"/);
  });

  it("catches what was missed at the next regular check, and that check keeps itself going", async () => {
    const channel = await slack();
    await held("Tidy", "archive");
    await settings({ reviewChannelId: channel });
    const [first] = await db.query("select key, run_at from jobs where type = 'notify-tick'");
    expect(first.run_at.getTime()).toBeGreaterThan(Date.now());
    await email();
    await drain();
    await db.query("delete from notifications"); // as if the first announcement had never been made
    calls = [];
    await tick(engine(), { accountId: ACCOUNT }, first.run_at);
    await drain();
    expect(calls).toHaveLength(1);
    expect(await db.query("select 1 from jobs where type = 'notify-tick' and status = 'queued'")).toHaveLength(2);
  });

  it("bundled: they arrive together at the end of the period, without those decided meanwhile", async () => {
    const channel = await slack();
    await held("Tidy", "archive");
    await settings({ reviewChannelId: channel, reviewBundleMinutes: 60 });
    const ids = [await email("One"), await email("Two"), await email("Three")];
    await drain();
    expect(calls).toHaveLength(0);
    expect(new Set((await listNotifications(db, ACCOUNT)).items.map((item) => item.sendAfter.getTime())).size).toBe(1);
    await bulkDecide(db, ACCOUNT, [{ id: (await actionsFor(db, ids[0]!))[0].id, decision: "reject" }]);
    await comeDue();
    await drain();
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls[0]!.body)).toContain("2 notifications");
    expect((await listNotifications(db, ACCOUNT, { status: "cancelled" })).items).toMatchObject([{ holdReason: "Already decided", content: { subject: "One" } }]);
  });
});

describe("connecting Telegram", () => {
  const from = (text: string, chatType = "private", chatId = "777") => ({ chatId, chatType, chatLabel: "@dana", text });
  async function bot() {
    const made = await createChannel(db, ACCOUNT, { kind: "telegram", name: "Phone", secret: TOKEN, userId: "user_test" });
    if (!made.ok) throw new Error(made.error);
    return { id: made.id, code: made.code! };
  }

  it("checks the token and registers the callback with its own secret", async () => {
    const { id } = await bot();
    await drain();
    expect(calls.map((call) => call.url.split("/").pop())).toEqual(["getMe", "setWebhook", "setMyCommands"]);
    expect(calls[1]!.body).toMatchObject({ url: `https://inbox.example.com/api/telegram/${id}`, allowed_updates: ["message", "callback_query"] });
    expect(calls[1]!.body.secret_token).toMatch(/^[\w-]{43}$/);
    expect(await getChannel(db, ACCOUNT, id)).toMatchObject({ status: "linking", botName: "my_inbox_bot", receivesClicks: true, linked: false });
  });

  it("links the private chat that sends the code, once", async () => {
    const { id, code } = await bot();
    expect(await linkChat(db, id, from("hello"))).toBe("ignored");
    expect(await linkChat(db, id, from("WRONGCODE2"))).toBe("wrong");
    expect(await linkChat(db, id, from(`/start ${code.toLowerCase()}`))).toBe("linked");
    expect(await getChannel(db, ACCOUNT, id)).toMatchObject({ status: "active", linked: true, chatLabel: "@dana" });
    expect(await linkChat(db, id, from(code, "private", "888"))).toBe("ignored");
    expect((await db.query("select chat_id from notify_channels"))[0].chat_id).toBe("777");
  });

  it("refuses a group, an expired code, an old code and guessing", async () => {
    const { id, code } = await bot();
    expect(await linkChat(db, id, from(code, "group"))).toBe("group");
    expect(await linkChat(db, id, from(code))).toBe("ignored"); // seen by others, so spent
    const second = await renewLinkCode(db, ACCOUNT, id, "user_test");
    const third = await renewLinkCode(db, ACCOUNT, id, "user_test");
    if (!second.ok || !third.ok) throw new Error("no code");
    expect(await linkChat(db, id, from(second.code))).toBe("wrong");
    await db.query("update notify_channels set link_code_expires_at = now() - interval '1 second'");
    expect(await linkChat(db, id, from(third.code))).toBe("ignored");
    const fourth = await renewLinkCode(db, ACCOUNT, id, "user_test");
    for (let n = 0; n < 10; n++) await linkChat(db, id, from(`GUESS0000${n}`));
    expect(await linkChat(db, id, from(fourth.ok ? fourth.code : ""))).toBe("ignored");
    expect((await getChannel(db, ACCOUNT, id))!.linked).toBe(false);
  });

  it("without a public address: finds the code by asking, and says no buttons will come", async () => {
    vi.stubEnv("APP_URL", "http://localhost:3000");
    const { id, code } = await bot();
    await drain();
    expect(calls.map((call) => call.url.split("/").pop())).toEqual(["getMe", "deleteWebhook"]);
    reply = () => Response.json({ ok: true, result: [{ update_id: 1, message: { chat: { id: 777, type: "private", first_name: "Dana" }, text: code } }] });
    await db.query("insert into jobs (type, key, payload) values ('telegram-link-check', 'c1', $1)", [JSON.stringify({ accountId: ACCOUNT, channelId: id })]);
    await drain();
    expect(await getChannel(db, ACCOUNT, id)).toMatchObject({ status: "active", linked: true, chatLabel: "Dana", receivesClicks: false });
  });

  it("removing it tells Telegram to stop and deletes the token", async () => {
    const { id } = await bot();
    await drain();
    expect(await removeChannel(db, ACCOUNT, id)).toEqual({ ok: true });
    expect(await listChannels(db, ACCOUNT)).toEqual([]);
    await drain();
    expect(calls.at(-1)!.url).toMatch(/deleteWebhook$/);
    expect(await db.query("select 1 from notify_channels")).toHaveLength(0);
  });
});

describe("secrets and channels", () => {
  it("are encrypted at rest, and neither lists nor the export contain them", async () => {
    await slack();
    const bot = await createChannel(db, ACCOUNT, { kind: "telegram", name: "Phone", secret: TOKEN, userId: "user_test" });
    await drain();
    const secretToken = calls.find((call) => call.url.endsWith("setWebhook"))!.body.secret_token;
    const stored = JSON.stringify([await db.query("select * from notify_channels"), await db.query("select * from jobs"), await db.query("select * from notify_messages")]);
    const exported = JSON.stringify(await exportAccountData(db, ACCOUNT));
    const listed = JSON.stringify(await listChannels(db, ACCOUNT));
    for (const secret of [HOOK, "abcdefghijklmnopqrstuvwx", TOKEN, "AAFabcdefghijklmnopqrstuvwxyz", secretToken, bot.ok ? bot.code! : "x"]) for (const text of [stored, exported, listed]) expect(text).not.toContain(secret);
    const rows = (await exportAccountData(db, ACCOUNT))!.tables.notify_channels!;
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row).toMatchObject({ secret_enc: "[not exported]", secret_hint: "[not exported]" });
    expect(rows.find((row) => row.kind === "telegram")).toMatchObject({ callback_secret_hash: "[not exported]", link_secret_hash: "[not exported]" });
  });

  it("cannot be saved without a key", async () => {
    vi.stubEnv("APP_ENCRYPTION_KEY", "");
    expect(await createChannel(db, ACCOUNT, { kind: "slack", name: "Mine", secret: HOOK, userId: "user_test" })).toMatchObject({ ok: false, error: expect.stringContaining("APP_ENCRYPTION_KEY") });
    expect(await db.query("select 1 from notify_channels")).toHaveLength(0);
  });

  it("a rule can be given a channel, and a channel in use cannot be removed", async () => {
    const channel = await slack();
    const rule = await addRule(db, { name: "Clients", conditions: { from: "dana@acme.test" }, continueMatching: true, actions: [{ type: "star" }] });
    expect(await setRuleChannel(db, ACCOUNT, channel, rule, true)).toEqual({ ok: true });
    expect(await setRuleChannel(db, ACCOUNT, channel, rule, true)).toEqual({ ok: true });
    expect((await db.query("select actions, continue_matching from rules"))[0]).toEqual({ actions: [{ type: "star" }, { type: "notify", params: { channelId: channel } }], continue_matching: true });
    expect(await removeChannel(db, ACCOUNT, channel)).toMatchObject({ ok: false, error: expect.stringContaining("Clients") });
    expect(await setRuleChannel(db, ACCOUNT, await slack("Second"), rule, true)).toMatchObject({ ok: false });
    expect(await setRuleChannel(db, ACCOUNT, channel, rule, false)).toEqual({ ok: true });
    expect(await removeChannel(db, ACCOUNT, channel)).toEqual({ ok: true });
  });
});
