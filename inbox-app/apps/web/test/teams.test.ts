import { createServer, type Server } from "node:http";
import { listChats, newEncryptionKey, signTeams, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT, call, OTHER_USER, reset, setupDb, USER } from "./helpers";

const later: Promise<unknown>[] = [];
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after: (work: () => Promise<unknown>) => void later.push(work()) }));
import { POST as heardRoute } from "@/app/api/teams/heard/route";
import { POST as notify } from "@/app/api/teams/notify/route";
import { POST as settings } from "@/app/api/teams-connect/route";
import { teamsAnswer } from "@/lib/teams/words";

/** The web server's side of the assistant in Teams: thinking, and what "yes" and "no" mean. */
const ENV = { APP_URL: "https://app.example", APP_ENCRYPTION_KEY: newEncryptionKey(), LLM_API_KEY: "test" };
let db: Db;
let gateway: Server;
let asked: any[] = [];
let reply: object[] = [];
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
  await db.query("delete from jobs");
  Object.assign(process.env, ENV, { LLM_BASE_URL: `http://127.0.0.1:${(gateway.address() as { port: number }).port}/v1` });
  asked = []; reply = []; later.length = 0;
  await db.query("insert into tool_connections (id, mail_account_id, name, url, app, app_account_id, status) values ('tc', $1, 'Teams', 'composio://teams', 'microsoft_teams', 'ca1', 'ready')", [ACCOUNT]);
  await db.query("insert into app_connect_attempts (id, connection_id, mail_account_id, user_id, app, app_account_id, status, expires_at) values ('at', 'tc', $1, $2, 'microsoft_teams', 'ca1', 'connected', now())", [ACCOUNT, USER]);
});
afterAll(async () => { for (const key of [...Object.keys(ENV), "LLM_BASE_URL"]) delete process.env[key]; gateway.close(); await db.close(); });

const change = (body: object) => call(settings, { body: { connectionId: "tc", ...body } });
let n = 0;
/** What the worker heard, passed on the way it does. */
async function hear(text: string) {
  const id = `tms_${(++n).toString(16).padStart(48, "0")}`;
  await db.query("insert into teams_messages (id, talk_id, ours, remote_id, body) select $1, id, false, $1, $2 from teams_talks", [id, text]);
  const answer = await call(heardRoute, { as: "nobody", body: { id }, headers: { "x-teams-signature": signTeams(id) } });
  await Promise.all(later.splice(0));
  return { id, status: answer.status };
}
const said = async () => (await db.query<{ body: string }>("select body from teams_messages where ours order by created_at desc limit 1"))[0]!.body;
const toolCall = (name: string, input: object) => ({ role: "assistant", tool_calls: [{ index: 0, id: "c1", type: "function", function: { name, arguments: JSON.stringify(input) } }] });
const two = (...titles: string[]) => ({ role: "assistant", tool_calls: titles.map((title, index) => ({ index, id: `c${index}`, type: "function", function: { name: "suggest_task", arguments: JSON.stringify({ title }) } })) });
const tasks = async () => (await db.query<{ title: string }>("select title from tasks order by title")).map((row) => row.title);

describe("the assistant in Teams", () => {
  it("answers once, in the same conversation, and keeps it with the other chats", async () => {
    expect((await change({ on: true })).status).toBe(200);
    reply = [{ role: "assistant", content: "**Ana** wrote <i>twice</i>.\n- one" }];
    const { id, status } = await hear("what is new?");
    expect(status).toBe(202);
    expect(await said()).toBe("<b>Ana</b> wrote &lt;i&gt;twice&lt;/i&gt;.<br>• one");
    expect(asked[0].messages[0].content).toContain("answering the person in Microsoft Teams");
    await call(heardRoute, { as: "nobody", body: { id }, headers: { "x-teams-signature": signTeams(id) } });
    await Promise.all(later.splice(0));
    expect(asked).toHaveLength(1);
    await hear("and when?");
    expect(asked.at(-1).messages.map((entry: any) => entry.role)).toEqual(["system", "user", "assistant", "user"]);
    await hear("new");
    await hear("hi");
    expect(asked.at(-1).messages).toHaveLength(2);
    expect(await listChats(db, { accountId: ACCOUNT, userId: USER })).toHaveLength(2);
    await hear("");
    expect(await said()).toContain("Inbox, archive the newsletters");
  });

  it("does something only after a plain yes, and the model is not asked about that", async () => {
    await change({ on: true });
    reply = [toolCall("suggest_task", { title: "Call Ana" }), { role: "assistant", content: "Ready." }];
    await hear("remind me to call Ana");
    expect(await said()).toMatch(/Add a task.*Call Ana.*Write <b>yes<\/b> to do it/);
    expect(await tasks()).toEqual([]);
    const before = asked.length;
    await hear("yes");
    expect([await tasks(), asked.length]).toEqual([["Call Ana"], before]);
    expect(await said()).toContain('<a href="https://app.example/tasks">See tasks</a>');
    await hear("yes"); // nothing is open: these are just words now
    expect([await tasks(), asked.length]).toEqual([["Call Ana"], before + 1]);
  });
  it("wants a number when there are several, and takes each once", async () => {
    await change({ on: true });
    reply = [two("One", "Two"), { role: "assistant", content: "Two tasks." }];
    await hear("two tasks please");
    expect(await said()).toMatch(/1\. Add a task.*yes 1.*2\. Add a task.*yes 2/);
    await hear("yes");
    expect([await said(), await tasks()]).toEqual(["Which one? Write “yes 1” to “yes 2”.", []]);
    await hear("yes 2");
    await hear("yes 2");
    expect(await said()).toContain("answered already");
    await hear("no 1");
    await hear("yes 3");
    expect(await said()).toBe("There is no number 3.");
    expect(await tasks()).toEqual(["Two"]);
  });

  it("is silent when switched off, when somebody signed in again, and for a made-up id", async () => {
    await change({ on: true });
    await db.query("update tool_connections set app_account_id = 'ca2'");
    await hear("hi");
    await db.query("update tool_connections set app_account_id = 'ca1'");
    await change({ on: false });
    await hear("hi");
    expect(asked).toEqual([]);
    expect((await call(heardRoute, { as: "nobody", body: { id: "tms_1" } })).status).toBe(400);
    expect((await call(heardRoute, { as: "nobody", body: { id: `tms_${"0".repeat(48)}` }, headers: { "x-teams-signature": "0".repeat(64) } })).status).toBe(401);
  });
  it("is switched on only by who signed in to that Teams", async () => {
    await db.query("insert into mailbox_members (mailbox_id, user_id, role) values ($1, $2, 'admin')", [ACCOUNT, OTHER_USER]).catch(() => {});
    expect((await change({ on: true, connectionId: "nope" })).status).toBe(404);
    await db.query("update app_connect_attempts set user_id = $1", [OTHER_USER]);
    expect(await change({ on: true })).toMatchObject({ status: 403, json: { error: expect.stringContaining("Only the person who signed in") } });
  });
  it("shows a card that is too long only in the app", () => {
    const card = (notes: string) => ({ kind: "task", title: "T", notes, priority: "normal", dueDay: null, message: null }) as never;
    const made = teamsAnswer("Hi", [{ id: "a", card: card("x".repeat(4000)) }, { id: "b", card: card("<b>short</b>") }], "https://app.example/c");
    expect(made.pressable).toEqual(["b"]);
    expect(made.html).toContain("Open it in the app");
    expect(made.html).toContain("&lt;b&gt;short&lt;/b&gt;");
  });
});

describe("notices from Microsoft", () => {
  it("sends the check back as plain text, and answers everybody the same", async () => {
    const check = await notify(new Request("https://app.example/api/teams/notify?validationToken=%3Cb%3Ehi", { method: "POST" }));
    expect([check.status, check.headers.get("content-type"), await check.text()]).toEqual([200, "text/plain; charset=utf-8", "<b>hi"]);
    for (const body of ["", "{", "[]", JSON.stringify({ value: [null, { subscriptionId: "s", clientState: "x" }] })]) expect((await notify(new Request("https://app.example/api/teams/notify", { method: "POST", body }))).status).toBe(202);
  });
});
