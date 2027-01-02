import { randomBytes } from "node:crypto";
import {
  appUser, changeTeams, finishApp, hearNotes, listConnections, listTeams, runUntilEmpty, saveCatalogue, sayInTeams, startApp, startTeams, sweepTeams, TEAMS_JOBS, verifyTeamsNotice, updateConnection, verifyTeamsSigned, type Db,
} from "@app/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeComposio, type FakeComposio } from "../../../packages/db/test/fake-composio";
import { lookAgain } from "../src/features/teams";
import { ACCOUNT, engineFor, fakePlanner, handlersFor, reset, setupDb } from "./harness";

process.env.APP_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

/** The worker's side of the assistant in Teams: what it reads, what it passes on, and what it writes. */
let db: Db;
let composio: FakeComposio;
let connectionId: string;
/** The chat of the person with themselves, and what the web server was told. */
let chat: { id: string; created_date_time: string; message_type: string; body: { content: string; content_type: string } }[];
let told: string[];
let subscribe: () => { status: number; json: any };
const who = { userId: "user_test", mailboxId: ACCOUNT };
beforeAll(async () => void (db = await setupDb()));
beforeEach(async () => {
  await reset(db);
  await db.query("delete from app_catalog; delete from app_auth_configs; delete from app_connect_attempts");
  composio = fakeComposio();
  chat = []; told = [];
  subscribe = () => ({ status: 200, json: { successful: true, data: { id: "sub1" } } });
  composio.world.run = (name, { arguments: args }) => {
    if (name.endsWith("LIST_MESSAGES_TO_SELF")) return { status: 200, json: { successful: true, data: { messages: chat } } };
    if (name.endsWith("SEND_MESSAGE_TO_SELF")) return { status: 200, json: { successful: true, data: { id: write(args.content) } } };
    if (name.endsWith("CREATE_SUBSCRIPTION")) return subscribe();
    return { status: 200, json: { successful: true, data: {} } };
  };
  vi.stubEnv("APP_URL", "https://app.test");
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const { id } = JSON.parse(String(init.body));
    expect(verifyTeamsSigned(id, new Headers(init.headers).get("x-teams-signature"))).toBe(true);
    told.push(id); return new Response(null, { status: 202 });
  });
  await saveCatalogue(db, await composio.client.catalogue());
  const started = await startApp(db, composio.client, { ...who, accountId: ACCOUNT, slug: "microsoft_teams", origin: "https://app.test", back: "/channels/teams" });
  if (!started.ok) throw new Error(started.error);
  composio.activate(started.url!.split("/").at(-1)!);
  expect(await finishApp(db, composio.client, { attemptId: (await db.query("select id from app_connect_attempts"))[0]!.id, userId: who.userId })).toMatchObject({ ok: true, back: "/channels/teams" });
  connectionId = (await listConnections(db, ACCOUNT))[0]!.id;
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
afterAll(() => db.close());

let count = 0;
let last = 0;
function write(content: string, minutesAgo = 0): string {
  const id = `n${++count}`;
  last = Math.max(last + 1, Date.now()); // never two in the same moment
  chat.unshift({ id, created_date_time: new Date(last - minutesAgo * 60_000).toISOString(), message_type: "message", body: { content, content_type: "html" } });
  return id;
}
/** One look, now, and everything that comes of it. */
const look = async () => {
  await db.query("update jobs set run_at = now() where type = $1 and status = 'queued'", [TEAMS_JOBS.listen]);
  await runUntilEmpty(db, handlersFor({ ...engineFor(db, fakePlanner()), apps: composio.client }), { backoffSeconds: 0 });
};
const heard = async () => (await db.query<{ body: string }>("select body from teams_messages where not ours order by created_at, body")).map((row) => row.body);
const called = (action: string) => composio.seen.filter((entry) => entry.path.endsWith(action)).map((entry) => entry.body);
const talk = async () => (await db.query("select * from teams_talks"))[0]!;
const on = async () => { expect(await startTeams(db, who, connectionId)).toEqual({ ok: true }); await look(); };

describe("listening in Teams", () => {
  it("hears what is meant for it, leaves notes alone, and never itself", async () => {
    write("<p>Inbox, from before</p>", 1);
    await on();
    expect(chat[0]!.body.content).toMatch(/^<b>Inbox app ›<\/b> I am here/);
    await look();
    expect(await heard()).toEqual([]);

    write("<p>Buy milk</p>");
    write("<p>Inbox,&nbsp;what is <b>new</b>?</p>");
    await look();
    await look();
    expect(await heard()).toEqual(["what is new?"]);
    expect(told).toHaveLength(1);
    expect((await db.query("select count(*)::int as n from teams_messages where body like '%milk%'"))[0]!.n).toBe(0);
    write("<p>And from Ana?</p>"); // right after: no opening word needed
    await look();
    expect(await heard()).toEqual(["what is new?", "And from Ana?"]);

    await db.query("update teams_talks set active_until = now() - interval '1 second'");
    write("<p>Call the bank</p>");
    await look();
    expect(await heard()).toHaveLength(2);
    await changeTeams(db, who, connectionId, { every: true });
    write("<p>Anything urgent?</p>");
    await sayInTeams(db, (await talk()).id, "My own words");
    await look();
    await look();
    expect((await heard()).at(-1)).toBe("Anything urgent?");
    expect(await heard()).toHaveLength(3);
  });

  it("does not answer what is hours old, nor a message twice", async () => {
    await on();
    const { id } = await talk();
    await db.query("update teams_talks set heard_until = now() - interval '1 day'");
    const at = new Date();
    expect(await hearNotes(db, id, [{ id: "old", text: "Inbox, hi", at: new Date(Date.now() - 3 * 3_600_000) }, { id: "a", text: "Inbox, one", at }])).toBe(1);
    expect(await hearNotes(db, id, [{ id: "a", text: "Inbox, one", at }])).toBe(0);
  });

  it("looks often while talking, seldom when quiet, and hardly at all once Microsoft tells it", () => {
    const talking = new Date(Date.now() + 60_000);
    expect(lookAgain({ active_until: talking, pushed_at: null, failures: 0 })).toBe(10_000);
    expect(lookAgain({ active_until: null, pushed_at: null, failures: 0 })).toBe(300_000);
    expect(lookAgain({ active_until: null, pushed_at: new Date(), failures: 0 })).toBe(3_600_000);
    expect(lookAgain({ active_until: talking, pushed_at: null, failures: 50 })).toBe(6 * 3_600_000);
  });
  it("has one look ahead at a time, and finds it again when it was lost", async () => {
    await on();
    const ahead = () => db.query("select 1 from jobs where type = $1 and status = 'queued'", [TEAMS_JOBS.listen]);
    expect(await ahead()).toHaveLength(1);
    await db.query("delete from jobs");
    await sweepTeams(db);
    expect(await ahead()).toHaveLength(0);
    await db.query("update teams_talks set next_at = now() - interval '10 minutes'");
    await sweepTeams(db);
    expect(await ahead()).toHaveLength(1);
  });
});

describe("being told by Microsoft", () => {
  it("asks once, believes only who knows the secret, and asks again before it ends", async () => {
    await on();
    await look();
    const [asked] = called("CREATE_SUBSCRIPTION");
    expect(called("CREATE_SUBSCRIPTION")).toHaveLength(1);
    expect(asked.arguments).toMatchObject({ resource: "/chats/48:notes/messages", notification_url: "https://app.test/api/teams/notify" });
    expect(asked.user_id).toBe(appUser(connectionId));
    const secret = asked.arguments.client_state;
    expect(JSON.stringify(await talk())).not.toContain(secret);
    expect(await verifyTeamsNotice(db, { subscriptionId: "sub1", clientState: "guess", lifecycle: false })).toBe(false);
    expect((await talk()).pushed_at).toBeNull();
    expect(await verifyTeamsNotice(db, { subscriptionId: "sub1", clientState: secret, lifecycle: false })).toBe(true);
    expect((await talk()).pushed_at).not.toBeNull();
    await verifyTeamsNotice(db, { subscriptionId: "sub1", clientState: secret, lifecycle: true });
    await look();
    expect(called("UPDATE_SUBSCRIPTION")[0].arguments).toMatchObject({ subscription_id: "sub1" });
    await changeTeams(db, who, connectionId, { live: false });
    await look();
    expect(called("DELETE_SUBSCRIPTION")).toHaveLength(1);
    expect(await verifyTeamsNotice(db, { subscriptionId: "sub1", clientState: secret, lifecycle: false })).toBe(false);
  });
  it("works without, and does not ask again all the time", async () => {
    subscribe = () => ({ status: 200, json: { successful: false, error: "Not allowed for this chat" } });
    await on();
    await look();
    expect(called("CREATE_SUBSCRIPTION")).toHaveLength(1);
    write("<p>Inbox hello</p>");
    await look();
    expect(await heard()).toEqual(["hello"]);
  });
});

describe("whose chat it is", () => {
  it("is switched on only by who signed in, for that sign-in, in one place", async () => {
    await db.query("insert into users (id, email) values ('user_two', 'two@mycompany.com')");
    expect(await startTeams(db, { userId: "user_two", mailboxId: ACCOUNT }, connectionId)).toMatchObject({ ok: false, error: expect.stringContaining("Only the person") });
    expect((await listTeams(db, { userId: "user_two", mailboxId: ACCOUNT }))[0]).toMatchObject({ mine: false, talk: null });
    await on();
    expect((await listTeams(db, who))[0]).toMatchObject({ mine: true, talk: { live: true, every: false } });
    // Somebody signed in again, perhaps as somebody else: it is silent until switched on anew.
    await db.query("update tool_connections set app_account_id = 'ca_other' where id = $1", [connectionId]);
    const calls = () => composio.seen.filter((entry) => entry.path.startsWith("/tools/execute/")).length;
    const before = calls();
    write("<p>Inbox hello</p>");
    await look();
    expect([await heard(), calls()]).toEqual([[], before]);
  });
  it("says what is wrong, and waits longer each time", async () => {
    await on();
    await updateConnection(db, ACCOUNT, connectionId, { paused: true });
    await look();
    expect(await talk()).toMatchObject({ failures: 1, error: expect.stringContaining("paused") });
    await updateConnection(db, ACCOUNT, connectionId, { paused: false });
    await look();
    expect(await talk()).toMatchObject({ failures: 0, error: null });
  });
  it("does not repeat an answer that may have arrived", async () => {
    await on();
    const run = composio.world.run;
    composio.world.run = (name, body) => (name.endsWith("SEND_MESSAGE_TO_SELF") ? { status: 504, json: null } : run(name, body));
    const before = called("SEND_MESSAGE_TO_SELF").length;
    await sayInTeams(db, (await talk()).id, "Once");
    await look();
    expect(called("SEND_MESSAGE_TO_SELF")).toHaveLength(before + 1);
  });
});
