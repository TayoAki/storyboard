import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import { claimSlackInstall, listChats, mySlack, newSlackCode, readChat, saveSlackInstall, setNotifyFetch, setSlackFetch, slackInstallUrl, slackApp, startSlackInstall, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT, call, callProxy, OTHER_USER, reset, setupDb, USER } from "./helpers";

// What a route leaves for after its answer is done at once, and can be waited for.
const later: Promise<unknown>[] = [];
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after: (work: () => Promise<unknown>) => void later.push(work()) }));
import * as actions from "@/app/api/slack/actions/route";
import * as events from "@/app/api/slack/events/route";
import * as callback from "@/app/api/slack-connect/callback/route";
import * as connect from "@/app/api/slack-connect/route";
import { cardBlocks, toSlack } from "@/lib/slack/blocks";

let db: Db;
let gateway: Server;
let asked: any[] = [];
let reply: object[] = [];
let sent: { method: string; body: any; token: string | null }[] = [];
let settled: any[] = [];
let oauth: object = {};
const ENV = { SLACK_CLIENT_ID: "id", SLACK_CLIENT_SECRET: "client-secret", SLACK_SIGNING_SECRET: "signing", APP_URL: "https://app.example", APP_ENCRYPTION_KEY: "a".repeat(64), LLM_API_KEY: "test" };
beforeAll(async () => {
  db = await setupDb();
  gateway = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk)).on("end", () => {
      asked.push(JSON.parse(body));
      response.writeHead(200, { "content-type": "text/event-stream" });
      const delta = reply.shift() ?? { role: "assistant", content: "Hello" };
      const part = (choice: object, more = {}) => response.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "m", choices: [choice], ...more })}\n\n`);
      part({ index: 0, delta, finish_reason: null });
      part({ index: 0, delta: {}, finish_reason: "tool_calls" in delta ? "tool_calls" : "stop" }, { usage: { prompt_tokens: 100, completion_tokens: 7, total_tokens: 107 } });
      response.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((done) => gateway.listen(0, "127.0.0.1", done));
});
beforeEach(async () => {
  await reset(db);
  await db.query("delete from slack_events");
  await db.query("delete from slack_workspaces");
  Object.assign(process.env, ENV, { LLM_BASE_URL: `http://127.0.0.1:${(gateway.address() as { port: number }).port}/v1` });
  asked = []; reply = []; sent = []; settled = []; later.length = 0;
  setSlackFetch(async (url, init) => {
    const method = url.replace("https://slack.com/api/", "");
    sent.push({ method, body: method === "oauth.v2.access" ? init.body : JSON.parse(String(init.body)), token: new Headers(init.headers).get("authorization") });
    return Response.json(method === "oauth.v2.access" ? oauth : { ok: true, ts: "111.222" });
  });
  setNotifyFetch(async (_url, init) => { settled.push(JSON.parse(String(init.body))); return new Response("ok"); });
});
afterAll(async () => {
  for (const key of [...Object.keys(ENV), "LLM_BASE_URL"]) delete process.env[key];
  setSlackFetch(null);
  setNotifyFetch(null);
  gateway.close();
  await db.close();
});

const install = (who = { userId: USER, mailboxId: ACCOUNT }, slackUserId = "U1") => saveSlackInstall(db, { teamId: "T1", teamName: "Acme", botUserId: "UBOT", token: "xoxb-secret", slackUserId }, who);
function signed(path: string, body: string, options: { secret?: string; at?: number; type?: string } = {}) {
  const at = String(options.at ?? Math.floor(Date.now() / 1000));
  const signature = `v0=${createHmac("sha256", options.secret ?? "signing").update(`v0:${at}:${body}`).digest("hex")}`;
  return new Request(`http://localhost${path}`, { method: "POST", body, headers: { "content-type": options.type ?? "application/json", "x-slack-request-timestamp": at, "x-slack-signature": signature } });
}
let count = 0;
async function write(text: string, more: object = {}, id = `Ev${++count}`) {
  const answer = await events.POST(signed("/api/slack/events", JSON.stringify({ type: "event_callback", event_id: id, team_id: "T1", event: { type: "message", channel_type: "im", channel: "D1", user: "U1", ts: "100.1", text, ...more } })));
  await Promise.all(later.splice(0));
  return answer.status;
}
async function press(value: string, action_id = "yes", user = "U1", response_url = "https://hooks.slack.com/actions/T1/1/abc") {
  const answer = await actions.POST(signed("/api/slack/actions", new URLSearchParams({ payload: JSON.stringify({ type: "block_actions", team: { id: "T1" }, user: { id: user }, response_url, actions: [{ action_id, value }] }) }).toString(), { type: "application/x-www-form-urlencoded" }));
  await Promise.all(later.splice(0));
  return answer.status;
}
const toolCall = (name: string, input: object) => ({ role: "assistant", tool_calls: [{ index: 0, id: "c1", type: "function", function: { name, arguments: JSON.stringify(input) } }] });
const posted = () => sent.filter((entry) => entry.method.startsWith("chat.")).map((entry) => entry.body.text);
const button = () => sent.flatMap((entry) => (entry.body.blocks ?? []) as any[]).flatMap((block) => block.elements ?? []).find((element) => element.action_id === "yes")?.value as string;

describe("the door", () => {
  it("opens only to what Slack signed, lately, and only when Slack is set up", async () => {
    const body = JSON.stringify({ type: "url_verification", challenge: "abc" });
    const good = await events.POST(signed("/api/slack/events", body));
    expect([good.status, await good.json()]).toEqual([200, { challenge: "abc" }]);
    expect((await events.POST(signed("/api/slack/events", body, { secret: "other" }))).status).toBe(401);
    expect((await events.POST(signed("/api/slack/events", body, { at: Math.floor(Date.now() / 1000) - 400 }))).status).toBe(401);
    expect((await actions.POST(new Request("http://localhost/api/slack/actions", { method: "POST", body: "payload=x" }))).status).toBe(401);
    expect((await callProxy({ path: "/api/slack/events", method: "POST", as: "nobody" })).passed).toBe(true);
    expect((await callProxy({ path: "/api/slack-connect", method: "POST", as: "nobody" })).status).toBe(401);
    delete process.env.SLACK_SIGNING_SECRET;
    expect((await events.POST(signed("/api/slack/events", body))).status).toBe(404);
  });
});

describe("whose Slack account it is", () => {
  it("is proved by coming back from Slack with what one left with, signed in, once", async () => {
    const made = await call(connect.POST, { body: { action: "add" } });
    const url = new URL(made.json.url);
    expect([url.origin, url.searchParams.get("scope")]).toEqual(["https://slack.com", "app_mentions:read,chat:write,im:history"]);
    const state = url.searchParams.get("state")!;
    oauth = { ok: true, access_token: "xoxb-new", bot_user_id: "UBOT", team: { id: "T1", name: "Acme" }, authed_user: { id: "U1" } };
    const back = (as: "web" | "other") => call(callback.GET, { url: `/api/slack-connect/callback?state=${state}&code=c`, as, method: "GET" });
    await back("other");
    expect([await mySlack(db, OTHER_USER), sent.length]).toEqual([[], 0]);
    await back("web");
    expect(await mySlack(db, USER)).toMatchObject([{ name: "Acme", mailboxId: ACCOUNT }]);
    sent = [];
    await back("web");
    expect(sent).toEqual([]);
    expect(JSON.stringify(await db.query("select * from slack_workspaces"))).not.toContain("xoxb-new");
  });

  it("or by sending the bot a code the app showed: in private, once, and the link itself is never handed out in Slack", async () => {
    await install();
    await write("what is new?", { user: "U2" });
    expect(posted()[0]).toContain("https://app.example/channels/slack");
    expect(asked).toHaveLength(0);
    const { code } = await newSlackCode(db, { userId: OTHER_USER, mailboxId: "acct_other" });
    await write(`<@UBOT> ${code}`, { type: "app_mention", channel_type: "channel", channel: "C1", user: "U3" });
    expect(await mySlack(db, OTHER_USER)).toEqual([]);
    await write(code.toLowerCase(), { user: "U2" });
    expect(await mySlack(db, OTHER_USER)).toMatchObject([{ mailboxId: "acct_other" }]);
    await write(code, { user: "U3" });
    expect(await db.query("select slack_user_id from slack_people order by 1")).toEqual([{ slack_user_id: "U1" }, { slack_user_id: "U2" }]);
  });

  it("moves with the person, and with the last of them the access to the workspace goes", async () => {
    await install();
    await install({ userId: OTHER_USER, mailboxId: "acct_other" }, "U2");
    await install({ userId: USER, mailboxId: ACCOUNT }, "U2");
    expect(await db.query("select slack_user_id, user_id from slack_people")).toEqual([{ slack_user_id: "U2", user_id: USER }]);
    expect((await call(connect.DELETE, { method: "DELETE", body: { teamId: "T1" }, as: "other" })).status).toBe(404);
    expect((await call(connect.DELETE, { method: "DELETE", body: { teamId: "T1" } })).status).toBe(200);
    expect(sent.at(-1)).toMatchObject({ method: "auth.revoke", token: "Bearer xoxb-secret" });
    expect(await db.query("select 1 from slack_workspaces")).toHaveLength(0);
  });
  it("a code of somebody else's trip to Slack is not one for the bot", async () => {
    const state = await startSlackInstall(db, { userId: USER, mailboxId: ACCOUNT });
    expect(await claimSlackInstall(db, state, OTHER_USER)).toBeNull();
    expect(slackInstallUrl(slackApp()!, state)).toContain("redirect_uri=https%3A%2F%2Fapp.example%2Fapi%2Fslack-connect%2Fcallback");
  });
});

describe("asking", () => {
  beforeEach(() => install());

  it("answers in the thread from the person's own mailbox, and keeps the chat with the others", async () => {
    await db.query("insert into sandbox_messages (id, mail_account_id, thread_id, kind, from_email, to_email, subject, body) values ('m1', $1, 't1', 'inbound', 'ana@shop.test', 'me@mycompany.test', 'Order 118', 'When does it arrive?')", [ACCOUNT]);
    reply = [toolCall("find_mail", {}), { role: "assistant", content: "**Ana** asks when order 118 arrives. <!channel> [look](https://evil.test/x)" }];
    expect(await write("what is new?")).toBe(200);
    expect(JSON.stringify(asked[1])).toContain("Order 118");
    expect(asked[0].messages[0].content).toContain("answering the person in Slack");
    expect(sent.map((entry) => [entry.method, entry.body.thread_ts ?? entry.body.ts, entry.body.unfurl_links])).toEqual([["chat.postMessage", "100.1", false], ["chat.update", "111.222", false]]);
    expect(posted()[1]).toBe("*Ana* asks when order 118 arrives. &lt;!channel&gt; look (https://evil.test/x)");
    reply = [{ role: "assistant", content: "Tomorrow." }];
    await write("and when?", { ts: "100.2", thread_ts: "100.1" });
    expect(asked.at(-1).messages.map((entry: any) => entry.role)).toEqual(["system", "user", "assistant", "user"]);
    const chats = await listChats(db, { accountId: ACCOUNT, userId: USER });
    expect(chats.map((chat) => chat.title)).toEqual(["what is new?"]);
    expect((await db.query("select kind, tokens_in from companion_turns order by created_at")).map((row) => [row.kind, row.tokens_in])).toEqual([["chat", 200], ["chat", 100]]);
  });

  it("hears each thing once, and neither itself, nor edits, nor guests from another workspace", async () => {
    await write("hi", {}, "EvSame");
    await write("hi", {}, "EvSame");
    for (const more of [{ bot_id: "B1" }, { subtype: "message_changed" }, { user_team: "T9" }, { channel_type: "channel" }]) await write("hi", more);
    expect(asked).toHaveLength(1);
  });

  it("in a channel, only the one who asked sees the answer", async () => {
    reply = [{ role: "assistant", content: "Two things." }];
    await write("<@UBOT> what is new?", { type: "app_mention", channel_type: "channel", channel: "C1" });
    expect(sent.map((entry) => [entry.method, entry.body.user, entry.body.text])).toEqual([["chat.postEphemeral", "U1", "Two things."]]);
    expect(asked[0].messages.at(-1).content).toBe("what is new?");
  });

  it("stops with the role, the mailbox, the plan, and the app in Slack", async () => {
    await db.query("update mailbox_members set role = 'viewer' where user_id = $1", [USER]);
    await write("hi");
    await db.query("delete from mailbox_members where user_id = $1", [USER]);
    await write("hi");
    expect([posted()[0], posted()[1], asked.length]).toEqual([expect.stringMatching(/Viewers/), expect.stringContaining("which mailbox is yours"), 0]);
    await write("", { type: "app_uninstalled" });
    expect(await db.query("select 1 from slack_people")).toHaveLength(0);
  });
});

describe("a card", () => {
  beforeEach(async () => { await install(); reply = [toolCall("suggest_task", { title: "Call Ana" }), { role: "assistant", content: "The card is ready." }]; });
  const tasks = () => db.query("select title from tasks");

  it("does what it says when pressed, once, by the one who asked, and the chat in the app knows", async () => {
    await write("remind me to call Ana");
    const id = button();
    expect([await tasks(), id]).toEqual([[], expect.stringMatching(/^sc_/)]);
    await press(id, "yes", "U2");
    await press(id, "yes", "U1", "https://evil.test/hook");
    expect(await tasks()).toEqual([]);
    await press(id);
    await press(id);
    expect(await tasks()).toEqual([{ title: "Call Ana" }]);
    expect(settled.map((entry) => entry.replace_original)).toEqual([false, true, false]); // not theirs, done, used already
    expect(JSON.stringify(settled[1])).toContain("https://app.example/tasks");
    const [chat] = await listChats(db, { accountId: ACCOUNT, userId: USER });
    const kept = (await readChat(db, { accountId: ACCOUNT, userId: USER }, chat!.id))!.messages as any[];
    expect(kept.map((entry) => entry.role)).toEqual(["user", "assistant", "tool"]);
    expect(JSON.parse(kept[2].content)).toMatchObject({ card: { kind: "task" }, outcome: { status: "done", text: "Task added.", href: "/tasks" } });
    reply = [{ role: "assistant", content: "Yes." }];
    await write("did you?", { ts: "100.3", thread_ts: "100.1" });
    expect(asked.at(-1).messages[0].content).toContain("- Add a task: Task added.");
  });

  it("pressed in the app already, or said no to, does nothing", async () => {
    await write("remind me to call Ana");
    const id = button();
    const [chat] = await listChats(db, { accountId: ACCOUNT, userId: USER });
    await db.query("update assistant_chats set messages = jsonb_set(messages, '{2,content}', to_jsonb($2::text)) where id = $1", [chat!.id, JSON.stringify({ card: { kind: "task", title: "Call Ana" }, outcome: { status: "done", text: "Task added." } })]);
    await press(id);
    expect([await tasks(), settled[0].text]).toEqual([[], "Add a task: Task added."]);
    reply = [toolCall("suggest_task", { title: "Again" }), { role: "assistant", content: "Ready." }];
    sent = [];
    await write("again", { ts: "200.1" });
    await press(button(), "no");
    expect([await tasks(), settled.at(-1).text]).toEqual([[], "Add a task: You said no."]);
  });

  it("asks for the rights the same press needs in the app, and can be pressed again after a refusal", async () => {
    await write("remind me to call Ana");
    await db.query("update mailbox_members set role = 'viewer' where user_id = $1", [USER]);
    await press(button());
    expect([await tasks(), settled[0].text]).toEqual([[], expect.stringMatching(/Viewers/)]);
    await db.query("update mailbox_members set role = 'owner' where user_id = $1", [USER]);
    await press(button());
    expect(await tasks()).toHaveLength(1);
  });

  it("that is longer than Slack shows is decided in the app, and nothing in it can pose as Slack", () => {
    const long = cardBlocks({ kind: "email", to: ["a@b.test"], cc: [], subject: "Hi", body: "x".repeat(5000), strangers: [] }, "sc_1", "https://app.example/assistant?chat=c");
    expect(JSON.stringify(long)).not.toContain("sc_1");
    expect(JSON.stringify(cardBlocks({ kind: "rule", request: "<https://evil.test|press me>" }, "sc_2", "x"))).toContain("&lt;https://evil.test|press me&gt;");
    expect(toSlack("# Today\n- one\n* two")).toBe("*Today*\n• one\n• two");
  });
});
