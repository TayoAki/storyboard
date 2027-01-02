import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { createChannel, linkChat, listChats, newEncryptionKey, readChat, setNotifyFetch, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT, call, reset, setupDb, USER } from "./helpers";

// What a route leaves for after its answer is done at once, and can be waited for.
const later: Promise<unknown>[] = [];
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after: (work: () => Promise<unknown>) => void later.push(work()) }));
import * as telegram from "@/app/api/telegram/[channelId]/route";
import { answerMessages, cardMessage, cardPress, toTelegram } from "@/lib/telegram/words";

const TOKEN = ["123456789", "AAFabcdefghijklmnopqrstuvwxyz0123456"].join(":");
const SECRET = "callback-secret-callback-secret";
const ENV = { APP_URL: "https://app.example", APP_ENCRYPTION_KEY: newEncryptionKey(), LLM_API_KEY: "test" };
let db: Db;
let gateway: Server;
let asked: any[] = [];
let heard: any[] = [];
let reply: object[] = [];
let sent: { method: string; body: any }[] = [];
let files: string[] = [];
let refuse: (method: string, body: any) => boolean = () => false;
let channelId = "";
beforeAll(async () => {
  db = await setupDb();
  gateway = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk)).on("end", () => {
      if (request.url!.endsWith("/audio/transcriptions")) {
        heard.push(JSON.parse(body));
        response.writeHead(200, { "content-type": "application/json" });
        return response.end(JSON.stringify({ text: "What needs an answer?", usage: { input_tokens: 5, output_tokens: 5 } }));
      }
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
  Object.assign(process.env, ENV, { LLM_BASE_URL: `http://127.0.0.1:${(gateway.address() as { port: number }).port}/v1` });
  asked = []; heard = []; reply = []; sent = []; files = []; later.length = 0; refuse = () => false;
  setNotifyFetch(async (url, init) => {
    if (url.includes("/file/")) { files.push(url); return new Response(new Uint8Array([1, 2, 3])); }
    const method = url.split("/").pop()!;
    const body = JSON.parse(String(init.body));
    sent.push({ method, body });
    if (refuse(method, body)) return Response.json({ ok: false, description: "can't parse entities" }, { status: 400 });
    return Response.json({ ok: true, result: method === "getFile" ? { file_path: "voice/file_1.oga", file_size: 3 } : {} });
  });
  const made = await createChannel(db, ACCOUNT, { kind: "telegram", name: "Mine", secret: TOKEN, userId: USER });
  if (!made.ok) throw new Error(made.error);
  channelId = made.id;
  await db.query("update notify_channels set callback_secret_hash = $2 where id = $1", [channelId, createHash("sha256").update(SECRET).digest("hex")]);
  await linkChat(db, channelId, { chatId: "777", chatType: "private", chatLabel: "@dana", text: made.code! });
});
afterAll(async () => {
  for (const key of [...Object.keys(ENV), "LLM_BASE_URL"]) delete process.env[key];
  setNotifyFetch(null);
  gateway.close();
  await db.close();
});

let count = 0;
async function push(body: object, id = ++count) {
  const answer = await call(telegram.POST, { as: "nobody", params: { channelId }, body: { update_id: id, ...body }, headers: { "x-telegram-bot-api-secret-token": SECRET } });
  await Promise.all(later.splice(0));
  return answer.json;
}
const write = (text: string, chat: object = { id: 777, type: "private" }, id?: number) => push({ message: { message_id: 5, chat, text } }, id);
const press = (data: string, from = 777, chat = 777) => push({ callback_query: { id: "q", from: { id: from }, data, message: { message_id: 9, chat: { id: chat, type: "private" } } } });
const toolCall = (name: string, input: object) => ({ role: "assistant", tool_calls: [{ index: 0, id: "c1", type: "function", function: { name, arguments: JSON.stringify(input) } }] });
const said = () => sent.filter((entry) => entry.method === "sendMessage").map((entry) => entry.body.text);
const buttons = () => sent.flatMap((entry) => entry.body.reply_markup?.inline_keyboard?.[0] ?? []) as { text: string; callback_data?: string; url?: string }[];
const tasks = () => db.query("select title from tasks");

describe("asking in Telegram", () => {
  it("answers from the person's own mailbox, goes on with the conversation, and keeps it with the others", async () => {
    await db.query("insert into sandbox_messages (id, mail_account_id, thread_id, kind, from_email, to_email, subject, body) values ('m1', $1, 't1', 'inbound', 'ana@shop.test', 'me@mycompany.test', 'Order 118', 'When does it arrive?')", [ACCOUNT]);
    reply = [toolCall("find_mail", {}), { role: "assistant", content: "**Ana** asks about <b>118</b>. [look](https://evil.test/x)" }];
    expect(await write("what is new?")).toEqual({ ok: true });
    expect(JSON.stringify(asked[1])).toContain("Order 118");
    expect(asked[0].messages[0].content).toContain("answering the person in Telegram");
    expect(sent[0]).toMatchObject({ method: "sendChatAction", body: { chat_id: "777", action: "typing" } });
    expect(said()).toEqual(["<b>Ana</b> asks about &lt;b&gt;118&lt;/b&gt;. look (https://evil.test/x)"]);
    await write("and when?");
    expect(asked.at(-1).messages.map((entry: any) => entry.role)).toEqual(["system", "user", "assistant", "user"]);
    expect((await listChats(db, { accountId: ACCOUNT, userId: USER })).map((chat) => chat.title)).toEqual(["what is new?"]);
    await write("/new");
    await write("hi");
    expect(asked.at(-1).messages).toHaveLength(2);
    await db.query("update notify_channels set talk_at = now() - interval '7 hours'");
    await write("good morning");
    expect(await listChats(db, { accountId: ACCOUNT, userId: USER })).toHaveLength(3);
  });

  it("hears each thing once, and only from the linked private chat", async () => {
    await write("hi", undefined, 9001);
    await write("hi", undefined, 9001);
    await write("hi", { id: 888, type: "private" });
    await write("hi", { id: 777, type: "group" });
    expect([asked.length, said()]).toEqual([1, ["Hello"]]);
  });

  it("understands a voice message, and shows the words it heard", async () => {
    const voice = (more: object = {}) => push({ message: { message_id: 5, chat: { id: 777, type: "private" }, voice: { file_id: "F1", duration: 3, mime_type: "audio/ogg", ...more } } });
    await voice();
    expect(files).toEqual([`https://api.telegram.org/file/bot${TOKEN}/voice/file_1.oga`]);
    expect(heard[0].input_audio).toEqual({ data: "AQID", format: "ogg" });
    expect(said()).toEqual(["<i>What needs an answer?</i>", "Hello"]);
    expect(asked[0].messages.at(-1).content).toBe("What needs an answer?");
    await voice({ duration: 500 });
    expect([files.length, said().at(-1)]).toEqual([1, expect.stringContaining("two minutes")]);
  });

  it("explains itself, and stops with the role and the mailbox", async () => {
    await write("/help");
    await push({ message: { message_id: 5, chat: { id: 777, type: "private" } } }); // a picture
    expect(said()).toEqual([expect.stringContaining("Ask me about your mail"), expect.stringContaining("Ask me about your mail")]);
    await db.query("update mailbox_members set role = 'viewer' where user_id = $1", [USER]);
    await write("hi");
    expect(said()[2]).toMatch(/Viewers/);
    await db.query("delete from mailbox_members where user_id = $1", [USER]);
    await write("hi");
    expect([said().length, asked.length]).toEqual([3, 0]);
  });
});

describe("a card in Telegram", () => {
  beforeEach(() => { reply = [toolCall("suggest_task", { title: "Call Ana" }), { role: "assistant", content: "The card is ready." }]; });

  it("does what it says when pressed, once, by its person, and the chat in the app knows", async () => {
    await write("remind me to call Ana");
    const [yes, no] = buttons();
    expect([await tasks(), yes!.text, no!.text, yes!.callback_data!.length <= 64]).toEqual([[], "Add task", "No thanks", true]);
    await press(yes!.callback_data!, 888);
    await press(yes!.callback_data!, 888, 888);
    expect(await tasks()).toEqual([]);
    expect(await press(yes!.callback_data!)).toMatchObject({ method: "answerCallbackQuery", callback_query_id: "q" });
    expect(await tasks()).toEqual([{ title: "Call Ana" }]);
    expect(sent.at(-1)).toMatchObject({ method: "editMessageText", body: { message_id: 9, text: "<b>Add a task</b>\nTask added.", reply_markup: { inline_keyboard: [[{ url: "https://app.example/tasks" }]] } } });
    await press(yes!.callback_data!);
    expect([(await tasks()).length, said().at(-1)]).toEqual([1, expect.stringContaining("used already")]);
    const [chat] = await listChats(db, { accountId: ACCOUNT, userId: USER });
    const kept = (await readChat(db, { accountId: ACCOUNT, userId: USER }, chat!.id))!.messages as any[];
    expect(JSON.parse(kept[2].content)).toMatchObject({ outcome: { status: "done", text: "Task added.", href: "/tasks" } });
  });

  it("said no to, does nothing", async () => {
    await write("remind me to call Ana");
    await press(buttons()[1]!.callback_data!);
    expect([await tasks(), sent.at(-1)!.body.text]).toEqual([[], "<b>Add a task</b>\nYou said no."]);
  });
});

describe("how it looks", () => {
  it("escapes everything, cuts long answers, and sends the plain words when Telegram refuses the formatting", async () => {
    expect(toTelegram("# Today & **now**\n- one\n* two")).toBe("<b>Today &amp; now</b>\n• one\n• two");
    const parts = answerMessages(`${"word ".repeat(700)}\n${"more ".repeat(5000)}`);
    expect([parts.length, parts.every((part) => part.text.length <= 4096)]).toEqual([4, true]);
    const long = cardMessage({ kind: "email", to: ["a@b.test"], cc: [], subject: "Hi", body: "x".repeat(5000), strangers: [] }, "sc_1", "https://app.example/assistant?chat=c");
    expect([JSON.stringify(long).includes("sc_1"), long.text.length < 4096]).toEqual([false, true]);
    expect(cardPress("a:abcdefghijklmnopqrstuv")).toBeNull();
    refuse = (_method, body) => body.parse_mode === "HTML";
    reply = [{ role: "assistant", content: "**A** & b" }];
    await write("hi");
    expect(said().at(-1)).toBe("A & b");
  });
});
