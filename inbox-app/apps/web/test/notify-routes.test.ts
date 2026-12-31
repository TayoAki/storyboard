import { getChannel, linkChat, newEncryptionKey, saveNotifySettings, type Db } from "@app/db";
import { randomUUID, createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as channel from "@/app/api/channels/[id]/route";
import * as link from "@/app/api/channels/[id]/link/route";
import * as rulesRoute from "@/app/api/channels/[id]/rules/route";
import * as testMessage from "@/app/api/channels/[id]/test/route";
import * as channels from "@/app/api/channels/route";
import * as notifySettings from "@/app/api/notifications/settings/route";
import * as drafts from "@/app/api/replies/drafts/route";
import * as labels from "@/app/api/replies/labels/route";
import * as reminders from "@/app/api/replies/reminders/route";
import * as telegram from "@/app/api/telegram/[channelId]/route";
import { navBadges } from "@/lib/nav-badges";
import { ACCOUNT, actionRow, addAction, addRule, call, jobsOfType, OTHER, reset, setupDb, USER } from "./helpers";

const HOOK = ["https://hooks.slack.com/services", "T00000000", "B00000000", "abcdefghijklmnopqrstuvwx"].join("/");
const TOKEN = ["123456789", "AAFabcdefghijklmnopqrstuvwxyz0123456"].join(":");

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => { await reset(db); vi.stubEnv("APP_ENCRYPTION_KEY", newEncryptionKey()); });
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.close());

const make = async (kind: "slack" | "telegram") => (await call(channels.POST, { body: { kind, name: "Mine", secret: kind === "slack" ? HOOK : TOKEN } })).json as { id: string; code?: string };

describe("/api/channels", () => {
  it("saves a channel and never gives its secret back, from any route", async () => {
    const slack = await make("slack");
    const bot = await make("telegram");
    expect(bot.code).toMatch(/^[A-Z0-9]{10}$/);
    const answers = [
      await call(channels.GET), await call(channel.GET, { params: { id: slack.id } }), await call(channel.GET, { params: { id: bot.id } }),
      await call(channel.PATCH, { method: "PATCH", params: { id: slack.id }, body: { name: "Renamed", secret: HOOK.replace("abc", "xyz") } }), await call(testMessage.POST, { method: "POST", params: { id: slack.id } }),
    ];
    for (const answer of answers) {
      expect(answer.status).toBe(200);
      expect(answer.text).not.toMatch(/services|AAFabc|secret|hash|v1\./i);
    }
    expect((await call(channels.GET)).json.channels).toHaveLength(2);
    expect((await call(channels.GET, { as: "other" })).json.channels).toEqual([]);
  });

  it("refuses anything that is not a real Slack address or bot token, and does not repeat it", async () => {
    for (const secret of ["https://evil.test/services/T1/B1/abcdefghijk", `${HOOK}@evil.test`, HOOK.replace("https", "http"), ""]) {
      const answer = await call(channels.POST, { body: { kind: "slack", name: "Mine", secret } });
      expect(answer.status).toBe(400);
      expect(answer.text).not.toContain("evil.test");
    }
    expect((await call(channels.POST, { body: { kind: "telegram", name: "Mine", secret: HOOK } })).status).toBe(400);
    expect((await call(channels.POST, { body: { kind: "email", name: "Mine", secret: HOOK } })).status).toBe(400);
    expect((await call(channels.POST, { body: { kind: "slack", name: " ", secret: HOOK } })).json.field).toBe("name");
    expect(await db.query("select 1 from notify_channels")).toHaveLength(0);
  });

  it("refuses to save without an encryption key", async () => {
    vi.stubEnv("APP_ENCRYPTION_KEY", "too short");
    const answer = await call(channels.POST, { body: { kind: "slack", name: "Mine", secret: HOOK } });
    expect(answer.status).toBe(400);
    expect(answer.json.error).toMatch(/APP_ENCRYPTION_KEY/);
    expect(await db.query("select 1 from notify_channels")).toHaveLength(0);
  });

  it("changes, tests, uses and removes a channel", async () => {
    const { id } = await make("slack");
    const params = { id };
    for (const body of [{ hourlyCap: 0 }, { hourlyCap: 2.5 }, { status: "active" }, { name: "" }]) expect((await call(channel.PATCH, { method: "PATCH", params, body })).status).toBe(400);
    expect((await call(channel.PATCH, { method: "PATCH", params, body: { hourlyCap: 5, paused: true } })).status).toBe(200);
    expect(await getChannel(db, ACCOUNT, id)).toMatchObject({ hourlyCap: 5, status: "paused", pausedBy: "user" });
    expect((await navBadges(ACCOUNT, db)).channels!.count).toBe(0); // paused on purpose is not a problem to flag
    expect((await call(testMessage.POST, { method: "POST", params })).status).toBe(200);
    expect((await call(testMessage.POST, { method: "POST", params })).status).toBe(409);
    const ruleId = await addRule(db, ACCOUNT, "Receipts");
    const theirs = await addRule(db, OTHER, "Theirs");
    expect((await call(rulesRoute.PUT, { method: "PUT", params, body: { ruleId: theirs, on: true } })).status).toBe(409);
    expect((await call(rulesRoute.PUT, { method: "PUT", params, body: { ruleId, on: true } })).status).toBe(200);
    expect((await call(channel.DELETE, { method: "DELETE", params })).json.error).toMatch(/Receipts/);
    await call(rulesRoute.PUT, { method: "PUT", params, body: { ruleId, on: false } });
    expect((await call(channel.DELETE, { method: "DELETE", params })).status).toBe(200);
    await db.query("insert into notify_channels (id, mail_account_id, kind, name, status, paused_by, secret_enc, secret_hint) values ('bad', $1, 'slack', 'x', 'paused', 'failures', 'x', 'x')", [ACCOUNT]);
    expect((await navBadges(ACCOUNT, db)).channels!.count).toBe(1);
  });

  it("gives a Telegram channel a new code", async () => {
    const { id, code } = await make("telegram");
    const fresh = await call(link.POST, { params: { id }, body: { action: "new_code" } });
    expect(fresh.json.code).not.toBe(code);
    expect((await call(link.POST, { params: { id }, body: { action: "check" } })).status).toBe(200);
    expect(await jobsOfType(db, "telegram-link-check")).toHaveLength(1);
    expect((await call(link.POST, { params: { id }, body: { action: "x" } })).status).toBe(400);
    expect((await call(testMessage.POST, { method: "POST", params: { id } })).status).toBe(409); // nothing linked yet
  });
});

describe("the Telegram webhook", () => {
  const SECRET = "callback-secret-callback-secret";
  async function bot() {
    const { id, code } = await make("telegram");
    await db.query("update notify_channels set callback_secret_hash = $2 where id = $1", [id, createHash("sha256").update(SECRET).digest("hex")]);
    return { id, code: code! };
  }
  const push = (channelId: string, body: unknown, secret: string | null = SECRET) => call(telegram.POST, { as: "nobody", params: { channelId }, body, headers: secret === null ? {} : { "x-telegram-bot-api-secret-token": secret } });
  const message = (text: string, chat: object = { id: 777, type: "private", username: "dana" }) => ({ update_id: 1, message: { message_id: 1, chat, text } });

  it("answers only a call that carries this channel's secret", async () => {
    const first = await bot();
    const { id: second } = await make("telegram");
    for (const answer of [await push(first.id, message(first.code), null), await push(first.id, message(first.code), "wrong"), await push(second, message(first.code)), await push("invented", message(first.code)), await push(first.id, message(first.code), "")]) expect(answer.status).toBe(401);
    expect((await getChannel(db, ACCOUNT, first.id))!.linked).toBe(false);
  });

  it("links the chat, and answers in the response", async () => {
    const { id, code } = await bot();
    expect((await push(id, message("AAAAAAAAAA"))).json).toMatchObject({ method: "sendMessage", chat_id: "777", text: expect.stringContaining("not right") });
    expect((await push(id, message(`/start ${code}`))).json).toMatchObject({ method: "sendMessage", text: expect.stringContaining("Connected") });
    expect(await getChannel(db, ACCOUNT, id)).toMatchObject({ linked: true, chatLabel: "@dana" });
    for (const body of [{}, { message: { chat: { id: "x" } } }, { callback_query: {} }, []]) expect(await push(id, body)).toMatchObject({ status: 200, json: { ok: true } });
  });

  it("a press decides only an action of the mailbox the chat belongs to", async () => {
    const { id, code } = await bot();
    await linkChat(db, id, { chatId: "777", chatType: "private", chatLabel: "@dana", text: code });
    await saveNotifySettings(db, ACCOUNT, { quiet: { on: false, start: "22:00", end: "07:00" }, reviewChannelId: id, reviewKinds: ["send"], reviewBundleMinutes: 0 });
    const mine = await addAction(db, ACCOUNT);
    const theirs = await addAction(db, OTHER);
    const button = async (actionId: string) => {
      const token = randomUUID().replaceAll("-", "").slice(0, 22);
      const notification = `nt_${token}`;
      await db.query("insert into notifications (id, mail_account_id, channel_id, kind, dedupe_key, action_id) values ($1,$2,$3,'review',$1,$4)", [notification, ACCOUNT, id, actionId]);
      const [action] = await db.query("select a.*, d.from_email, d.subject from actions_log a join decisions d on d.id = a.decision_id where a.id = $1", [actionId]);
      const shown = createHash("sha256").update(JSON.stringify([action.type, action.from_email, action.subject, action.delay_minutes, []])).digest("hex");
      await db.query(
        "insert into notify_button_tokens (id, notification_id, mail_account_id, channel_id, chat_id, action_id, token_hash, shown_hash, can_approve, expires_at) values ($1,$2,$3,$4,'777',$5,$6,$7,true, now() + interval '1 hour')",
        [token, notification, ACCOUNT, id, actionId, createHash("sha256").update(token).digest("hex"), shown],
      );
      return `a:${token}`;
    };
    const pressed = (data: string) => push(id, { callback_query: { id: "q1", from: { id: 777 }, data, message: { chat: { id: 777, type: "private" } } } });
    expect((await pressed(await button(theirs.actionId))).json).toMatchObject({ method: "answerCallbackQuery", callback_query_id: "q1", text: "That item was not found." });
    expect((await actionRow(db, theirs.actionId)).status).toBe("awaiting_approval");
    expect((await pressed(await button(mine.actionId))).json.text).toBe("Approved from Telegram.");
    expect((await actionRow(db, mine.actionId)).status).toBe("pending");
    expect(await db.query("select kind, actor from action_events")).toEqual([{ kind: "approved", actor: "me@mycompany.test (from Telegram)" }]);
    expect((await db.query("select linked_user_id from notify_channels where id = $1", [id]))[0].linked_user_id).toBe(USER);
  });
});

describe("settings", () => {
  const good = { quiet: { on: true, start: "22:00", end: "07:00" }, reviewChannelId: null, reviewKinds: ["send"], reviewBundleMinutes: 30 };
  it("notifications: refuses bad times and another mailbox's channel, saves the rest", async () => {
    const { id } = await make("slack");
    for (const body of [{}, { ...good, quiet: { on: true, start: "25:00", end: "07:00" } }, { ...good, quiet: { on: true, start: "07:00", end: "07:00" } }, { ...good, reviewKinds: ["x"] }, { ...good, reviewBundleMinutes: 9999 }, { ...good, reviewChannelId: id, reviewKinds: [] }]) {
      expect((await call(notifySettings.PUT, { method: "PUT", body })).status, JSON.stringify(body)).toBe(400);
    }
    expect((await call(notifySettings.PUT, { as: "other", method: "PUT", body: { ...good, reviewChannelId: id } })).status).toBe(400);
    expect((await call(notifySettings.PUT, { method: "PUT", body: { ...good, reviewChannelId: id } })).status).toBe(200);
    expect((await call(notifySettings.GET)).json.settings).toEqual({ ...good, reviewChannelId: id });
    expect((await call(notifySettings.GET, { as: "other" })).json.settings.reviewChannelId).toBeNull();
    expect(await jobsOfType(db, "notify-tick")).toHaveLength(1);
  });

  it("status labels: refuses unusable names; on, renamed and off again", async () => {
    expect((await call(labels.PUT, { method: "PUT", body: { needsReply: "A", waiting: "a", done: "Inbox" } })).json.issues).toEqual({ waiting: expect.any(String), done: expect.any(String) });
    expect((await call(labels.PUT, { method: "PUT", body: { needsReply: "A" } })).status).toBe(400);
    expect((await call(labels.PUT, { method: "PUT", body: { needsReply: "A", waiting: "B", done: "C" } })).status).toBe(200);
    expect((await call(labels.GET)).json.settings).toMatchObject({ enabled: true, names: { needsReply: "A" } });
    expect((await call(labels.DELETE, { method: "DELETE" })).json).toEqual({ ok: true, removing: 0 });
    expect((await call(labels.GET)).json.settings.enabled).toBe(false);
  });

  it("reminders: another mailbox's channel is refused", async () => {
    const { id } = await make("slack");
    const body = { enabled: true, needsReplyDays: 2, waitingDays: 4, channelId: id };
    expect((await call(reminders.PUT, { as: "other", method: "PUT", body })).json.field).toBe("channelId");
    expect((await call(reminders.PUT, { method: "PUT", body: { ...body, waitingDays: 90 } })).status).toBe(400);
    expect((await call(reminders.PUT, { method: "PUT", body: "x" })).status).toBe(400);
    expect((await call(reminders.PUT, { method: "PUT", body })).status).toBe(200);
    expect((await call(reminders.GET)).json.settings).toEqual(body);
  });

  it("old drafts: off by default, one look at a time, and only this mailbox's drafts can be chosen", async () => {
    expect((await call(drafts.GET)).json).toMatchObject({ settings: { enabled: false, days: 14 }, drafts: [] });
    expect((await call(drafts.PUT, { method: "PUT", body: { enabled: true, days: 0 } })).status).toBe(400);
    expect((await call(drafts.PUT, { method: "PUT", body: { enabled: false, days: 7 } })).status).toBe(200);
    expect((await call(drafts.POST, { body: { action: "scan" } })).status).toBe(200);
    expect((await call(drafts.POST, { body: { action: "scan" } })).status).toBe(409);
    await db.query("insert into ai_drafts (id, mail_account_id, source, source_id, draft_id, thread_id, to_address, subject, written_at, status) values ('ad1', $1, 'rule', 'a', 'd', 't', 'x@y.test', 'Private', now() - interval '30 days', 'old')", [ACCOUNT]);
    expect((await call(drafts.POST, { as: "other", body: { action: "delete", ids: ["ad1"] } })).status).toBe(409);
    expect((await call(drafts.GET, { as: "other" })).text).not.toContain("Private");
    expect((await call(drafts.POST, { body: { action: "delete", ids: [] } })).status).toBe(400);
    expect((await call(drafts.POST, { body: { action: "delete", ids: ["ad1"] } })).json).toEqual({ ok: true, count: 1 });
  });
});
