import { randomBytes } from "node:crypto";
import {
  appUser, catalogueFacts, decideToolCall, removeConnection, finishApp, getApp, getToolCall, keepOwnConfig, listConnections, listDefinitions, prepareAppCall, refreshCatalogue, runUntilEmpty, saveCatalogue, searchActions, searchApps, setLookups,
  setToolAllowed, startApp, updateConnection, type Db,
} from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fakeComposio, type FakeComposio } from "../../../packages/db/test/fake-composio";
import { ACCOUNT, engineFor, fakePlanner, handlersFor, OWNER, reset, setupDb } from "./harness";

process.env.APP_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

/** Apps connected through Composio, from the list to the answer, with a Composio that stands in. */
let db: Db;
let composio: FakeComposio;
let userId: string;
beforeAll(async () => void (db = await setupDb()));
beforeEach(async () => {
  await reset(db);
  await db.query("delete from app_catalog; delete from app_auth_configs; delete from app_connect_attempts; delete from jobs");
  composio = fakeComposio();
  userId = (await db.query<{ user_id: string }>("select user_id from mail_accounts where id = $1", [ACCOUNT]))[0]!.user_id;
  await saveCatalogue(db, await composio.client.catalogue());
});
afterAll(() => db.close());

const work = () => runUntilEmpty(db, handlersFor({ ...engineFor(db, fakePlanner()), apps: composio.client }), { backoffSeconds: 0 });
const start = (slug: string, more: object = {}) => startApp(db, composio.client, { accountId: ACCOUNT, userId, slug, origin: "https://app.test", ...more });
const attemptId = async () => (await db.query<{ id: string }>("select id from app_connect_attempts order by created_at desc limit 1"))[0]!.id;
async function connect(slug: string) {
  const started = await start(slug);
  if (!started.ok) throw new Error(started.error);
  if (started.url) {
    composio.activate(started.url.split("/").at(-1)!);
    const done = await finishApp(db, composio.client, { attemptId: await attemptId(), userId });
    if (!done.ok) throw new Error(done.error);
  }
  await work();
  return (await listConnections(db, ACCOUNT)).find((entry) => entry.app === slug)!;
}
const action = async (connectionId: string, words: string) => (await searchActions(db, ACCOUNT, { connectionId, words })).actions[0]!;
async function send(actionId: string, values: object) {
  const made = await prepareAppCall(db, ACCOUNT, actionId, values);
  if (!made.ok) throw new Error(made.error);
  expect(await decideToolCall(db, ACCOUNT, made.id, { decision: "approve", digest: made.digest, by: OWNER })).toMatchObject({ ok: true });
  await work();
  return (await getToolCall(db, ACCOUNT, made.id))!;
}

describe("the list of apps", () => {
  it("holds what can be connected, leaves out Composio's own tools, and takes pictures from one place only", async () => {
    expect(await catalogueFacts(db)).toMatchObject({ total: 4, ready: 3 });
    expect(await getApp(db, "composio")).toBeNull();
    expect((await getApp(db, "slack"))!.logo).toContain("logos.composio.dev");
    expect((await getApp(db, "stripe"))!.logo).toBeNull();
    expect((await searchApps(db, { words: "STRI" })).apps.map((app) => app.slug)).toEqual(["stripe"]);
    expect((await searchApps(db, { words: "100%_" })).total).toBe(0);
  });
  it("is fetched again after a day, and not thrown away for a short answer", async () => {
    expect(await refreshCatalogue(db, new Date())).toBe(false);
    expect(await refreshCatalogue(db, new Date(Date.now() - 25 * 3_600_000))).toBe(true);
    await expect(saveCatalogue(db, [])).rejects.toThrow(/old list is kept/);
    expect((await catalogueFacts(db)).total).toBe(4);
  });
});

describe("connecting", () => {
  it("goes through the service's page, and every connection is its own user at Composio", async () => {
    const slack = await connect("slack");
    expect(slack).toMatchObject({ status: "ready", lookups: true, tools: 2 });
    expect([...composio.accounts.values()][0]!.user_id).toBe(appUser(slack.id));
    expect(composio.configs.map((config) => config.name)).toEqual(["inbox-app slack"]);
    // Connected is allowed: nobody has to go through hundreds of actions first.
    expect((await listDefinitions(db, ACCOUNT, slack.id)).map((tool) => tool.state)).toEqual(["allowed", "allowed"]);
    await connect("stripe");
    expect((await listConnections(db, ACCOUNT)).find((entry) => entry.app === "stripe")!.lookups).toBe(false);
  });
  it("connects at once where there is nothing to sign in to, and only once", async () => {
    const news = await connect("hackernews");
    expect(await start("hackernews")).toMatchObject({ ok: true, connectionId: news.id });
    expect(composio.accounts.size).toBe(0);
  });
  it("believes Composio and not the address: unfinished, foreign, reused and somebody else's sign-ins are refused and cleared away", async () => {
    await start("slack");
    const first = await attemptId();
    expect(await finishApp(db, composio.client, { attemptId: first, userId: "somebody_else" })).toMatchObject({ ok: false });
    expect(await finishApp(db, composio.client, { attemptId: first, userId })).toMatchObject({ ok: false, app: "slack", error: expect.stringContaining("not completed") });
    expect(composio.accounts.size).toBe(0);
    expect(await finishApp(db, composio.client, { attemptId: first, userId })).toMatchObject({ ok: false, error: expect.stringContaining("used already") });
    const second = await start("slack");
    const held = composio.accounts.get((second as { url: string }).url.split("/").at(-1)!)!;
    Object.assign(held, { status: "ACTIVE", user_id: "another-product" });
    expect(await finishApp(db, composio.client, { attemptId: await attemptId(), userId })).toMatchObject({ ok: false });
    expect(composio.accounts.size, "an account that is not ours is never removed").toBe(1);
    expect(await listConnections(db, ACCOUNT)).toEqual([]);
  });
  it("says when a service must be registered with first, and works once an operator has done it", async () => {
    expect(await start("xero")).toMatchObject({ ok: false, error: expect.stringContaining("registered") });
    const wanted = (await composio.client.setupFields("xero"))!;
    expect(wanted.fields.map((field) => [field.name, field.required, field.secret])).toEqual([["client_id", true, false], ["client_secret", true, true]]);
    await keepOwnConfig(db, "xero", await composio.client.ownSettings("xero", wanted.scheme, { client_id: "a", client_secret: "b" }));
    expect(await getApp(db, "xero")).toMatchObject({ ready: true, own: true });
    expect((await connect("xero")).status).toBe("ready");
  });
  it("gives the access back when it is disconnected, however that happens", async () => {
    const slack = await connect("slack");
    await removeConnection(db, ACCOUNT, slack.id);
    await work();
    expect(composio.accounts.size).toBe(0);
    await connect("slack");
    await db.query("delete from tool_connections");
    await work();
    expect(composio.accounts.size).toBe(0);
  });
  it("says so when the sign-in no longer works, and can be signed in to again on the same connection", async () => {
    const slack = await connect("slack");
    [...composio.accounts.values()][0]!.status = "EXPIRED";
    await db.query("insert into jobs (type, key, payload) values ('tool-check', 'again', $1)", [JSON.stringify({ accountId: ACCOUNT, connectionId: slack.id })]);
    await work();
    expect((await listConnections(db, ACCOUNT))[0]).toMatchObject({ status: "failed", error: expect.stringContaining("Sign in again") });
    const again = await start("slack", { again: slack.id });
    composio.activate((again as { url: string }).url.split("/").at(-1)!);
    expect(await finishApp(db, composio.client, { attemptId: await attemptId(), userId })).toMatchObject({ ok: true, connectionId: slack.id });
    await work();
    expect(await listConnections(db, ACCOUNT)).toMatchObject([{ id: slack.id, status: "ready" }]);
    expect([...composio.accounts.values()].map((entry) => entry.status), "the old account is given back").toEqual(["ACTIVE"]);
  });
});

describe("using one", () => {
  it("sends exactly the text that was approved, once, as that connection's user", async () => {
    const slack = await connect("slack");
    const call = await send((await action(slack.id, "send message")).id, { text: "Hi “there”", count: 2 });
    expect(call).toMatchObject({ status: "done", result: expect.stringContaining("ok") });
    const [request, ...more] = composio.seen.filter((entry) => entry.path.startsWith("/tools/execute/"));
    expect(more).toEqual([]);
    expect(request).toMatchObject({ path: "/tools/execute/SLACK_SEND_MESSAGE", body: { user_id: appUser(slack.id), connected_account_id: slack.appAccountId, version: "v1", arguments: { text: "Hi “there”", count: 2 } } });
    expect(request!.raw).toContain(`"arguments":${call.argumentsText}`);
  });
  it("does nothing without the digest of what was shown, with wrong values, when switched off, or when paused", async () => {
    const slack = await connect("slack");
    const { id } = await action(slack.id, "send message");
    expect(await prepareAppCall(db, ACCOUNT, id, { txt: 1 })).toMatchObject({ ok: false, error: expect.stringContaining("missing") });
    expect(await prepareAppCall(db, "acct_nobody", id, { text: "x" })).toMatchObject({ ok: false });
    const made = await prepareAppCall(db, ACCOUNT, id, { text: "x" });
    expect(await decideToolCall(db, ACCOUNT, (made as { id: string }).id, { decision: "approve", digest: "other", by: OWNER })).toMatchObject({ ok: false });
    await setToolAllowed(db, ACCOUNT, id, null);
    expect(await prepareAppCall(db, ACCOUNT, id, { text: "x" })).toMatchObject({ ok: false, error: expect.stringContaining("switched off") });
    await updateConnection(db, ACCOUNT, slack.id, { paused: true });
    expect((await searchActions(db, ACCOUNT, { words: "list" })).total).toBe(0);
    await work();
    expect(composio.seen.filter((entry) => entry.path.startsWith("/tools/execute/"))).toEqual([]);
  });
  it("tells a refusal, a problem in the app and silence apart, and never tries twice", async () => {
    const slack = await connect("slack");
    const { id } = await action(slack.id, "send message");
    const answers: [{ status: number; json: any }, object][] = [
      [{ status: 200, json: { successful: false, error: "channel_not_found", data: {} } }, { status: "tool_error", error: "channel_not_found" }],
      [{ status: 400, json: { error: { message: "Bad value" } } }, { status: "failed", error: "Bad value" }],
      [{ status: 502, json: null }, { status: "unknown" }],
    ];
    for (const [reply, expected] of answers) { composio.world.run = () => reply; expect(await send(id, { text: "x" })).toMatchObject(expected); }
    expect(composio.seen.filter((entry) => entry.path.startsWith("/tools/execute/"))).toHaveLength(3);
  });
  it("keeps what the person switched off, when the app changes its actions", async () => {
    const slack = await connect("slack");
    await setToolAllowed(db, ACCOUNT, (await action(slack.id, "send message")).id, null);
    composio.world.actions = (slug) => composio.actions(slug).map((entry) => ({ ...entry, description: "New words" }));
    await db.query("insert into jobs (type, key, payload) values ('tool-check', 'later', $1)", [JSON.stringify({ accountId: ACCOUNT, connectionId: slack.id })]);
    await work();
    expect((await listDefinitions(db, ACCOUNT, slack.id)).map((tool) => [tool.name, tool.state, tool.description])).toEqual([["SLACK_LIST_ITEMS", "allowed", "New words"], ["SLACK_SEND_MESSAGE", "new", "New words"]]);
  });
  it("finds actions by their words, and by whether they change something", async () => {
    const slack = await connect("slack");
    expect((await searchActions(db, ACCOUNT, { kind: "reads" })).actions.map((entry) => entry.name)).toEqual(["SLACK_LIST_ITEMS"]);
    expect((await searchActions(db, ACCOUNT, { kind: "changes" })).actions.map((entry) => entry.name)).toEqual(["SLACK_SEND_MESSAGE"]);
    expect(await setLookups(db, ACCOUNT, slack.id, false)).toEqual({ ok: true });
    expect(await setLookups(db, "acct_nobody", slack.id, true)).toMatchObject({ ok: false });
  });
});
