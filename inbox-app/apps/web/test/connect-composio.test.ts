import { CONNECT_ATTEMPT_TTL_MS, findSession, latestConnections, listMailboxes, type Db } from "@app/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as check } from "@/app/api/accounts/[id]/check/route";
import { DELETE as removeMailbox } from "@/app/api/accounts/[id]/route";
import { GET as callback } from "@/app/api/accounts/connect/composio/callback/route";
import { POST as begin } from "@/app/api/accounts/connect/composio/route";
import { composioConfigured, composioConnector, ConnectorError, type Fetch, type MailboxConnector } from "@/lib/connect/composio";
import { beginConnection, completeConnection } from "@/lib/connect/flow";
import { ACCOUNT, OTHER_USER, USER, call, reset, setupDb, tokenFor } from "./helpers";

/**
 * Connecting Gmail through Composio, without Composio: `fetch` is stubbed.
 * These tests show that the requests are the documented ones and that the
 * return is checked properly. They do not show that Composio's real answers
 * have the shapes assumed.
 */

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
afterAll(() => db.close());

const BASE = "https://backend.composio.dev/api/v3.1";
type Sent = { method: string; url: string; headers: Record<string, string>; body: any };
type Answers = Partial<Record<"configs" | "createConfig" | "link" | "account" | "profile" | "trigger" | "remove", { status?: number; json?: unknown }>>;

/** Stands in for Composio's API, answering each documented endpoint and recording every request. */
function fakeComposio(answers: Answers = {}) {
  const sent: Sent[] = [];
  const reply = (key: keyof Answers, fallback: unknown, status = 200) => Response.json(answers[key]?.json ?? fallback, { status: answers[key]?.status ?? status });
  const fetcher: Fetch = async (url, init) => {
    const method = init?.method ?? "GET";
    sent.push({ method, url, headers: Object.fromEntries(new Headers(init?.headers)), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const path = url.slice(BASE.length);
    if (method === "GET" && path.startsWith("/auth_configs")) return reply("configs", { items: [{ id: "ac_other_product", name: "Somebody else’s", status: "ENABLED", toolkit: { slug: "gmail" } }, { id: "ac_gmail", name: "inbox-app gmail", status: "ENABLED", toolkit: { slug: "gmail" } }] });
    if (method === "POST" && path === "/auth_configs") return reply("createConfig", { toolkit: { slug: "gmail" }, auth_config: { id: "ac_new", is_composio_managed: true } }, 201);
    if (method === "POST" && path === "/connected_accounts/link") return reply("link", { link_token: "lt", redirect_url: "https://connect.composio.dev/link/lt", expires_at: "2027-01-01T00:00:00Z", connected_account_id: "ca_123" }, 201);
    if (method === "GET" && path.startsWith("/connected_accounts/")) return reply("account", { id: "ca_123", status: "ACTIVE", toolkit: { slug: "gmail" }, status_reason: null });
    if (method === "DELETE" && path.startsWith("/connected_accounts/")) return reply("remove", {});
    if (method === "POST" && path === "/tools/execute/GMAIL_GET_PROFILE") return reply("profile", { successful: true, data: { emailAddress: "Real.Person@gmail.com", messagesTotal: 10 } });
    if (method === "POST" && path === "/trigger_instances/GMAIL_NEW_GMAIL_MESSAGE/upsert") return reply("trigger", { trigger_id: "ti_1", type: "webhook", fallback_reason: null, polling_interval: null });
    if (path.startsWith("/webhook_subscriptions")) return Response.json({ items: [{ webhook_url: "https://app.example/api/ingest/composio", secret: "s" }] });
    return Response.json({ error: { message: `unexpected ${method} ${path}` } }, { status: 500 });
  };
  return { fetcher, sent, connector: composioConnector({ apiKey: "key-abc", fetch: fetcher }) };
}

describe("the Composio module (stubbed HTTP)", () => {
  it("creates a hosted sign-in link for the user through the project's Gmail auth config", async () => {
    const { connector, sent } = fakeComposio();
    const link = await connector.createLink({ userId: "user_1", callbackUrl: "https://app.example/back?attempt=a1" });
    expect(link).toEqual({ redirectUrl: "https://connect.composio.dev/link/lt", connectedAccountId: "ca_123", expiresAt: "2027-01-01T00:00:00Z" });
    expect(sent.map((request) => `${request.method} ${request.url.slice(BASE.length)}`)).toEqual(["GET /auth_configs?toolkit_slug=gmail&limit=50", "POST /connected_accounts/link"]);
    expect(sent[1]!.body).toEqual({ auth_config_id: "ac_gmail", user_id: "user_1", callback_url: "https://app.example/back?attempt=a1" });
    for (const request of sent) expect(request.headers["x-api-key"]).toBe("key-abc");
    // Nothing resembling a password or token is ever sent.
    expect(JSON.stringify(sent)).not.toMatch(/password|refresh_token|access_token/i);
    // The auth config is looked up once per connector.
    await connector.createLink({ userId: "user_1", callbackUrl: "https://app.example/back" });
    expect(sent.filter((request) => request.url.includes("/auth_configs"))).toHaveLength(1);
  });

  it("uses a configured auth config id, or creates one on Composio-managed auth when the project has none", async () => {
    const configured = fakeComposio();
    await composioConnector({ apiKey: "k", authConfigIds: { gmail: "ac_fixed" }, fetch: configured.fetcher }).createLink({ userId: "u", callbackUrl: "https://a/b" });
    expect(configured.sent).toHaveLength(1);
    expect(configured.sent[0]!.body.auth_config_id).toBe("ac_fixed");

    const empty = fakeComposio({ configs: { json: { items: [{ id: "ac_off", status: "DISABLED", toolkit: { slug: "gmail" } }, { id: "ac_slack", status: "ENABLED", toolkit: { slug: "slack" } }] } } });
    await empty.connector.createLink({ userId: "u", callbackUrl: "https://a/b" });
    expect(empty.sent[1]).toMatchObject({ method: "POST", url: `${BASE}/auth_configs`, body: { toolkit: { slug: "gmail" }, auth_config: { type: "use_composio_managed_auth", name: "inbox-app gmail" } } });
    expect(empty.sent[2]!.body.auth_config_id).toBe("ac_new");
  });

  it("reads a connection, the mailbox address and creates the new-mail trigger with the documented requests", async () => {
    const { connector, sent } = fakeComposio();
    expect(await connector.getConnection("ca_123")).toEqual({ id: "ca_123", status: "ACTIVE", toolkit: "gmail", statusReason: null });
    expect(await connector.mailboxAddress({ userId: "user_1", connectedAccountId: "ca_123" })).toBe("real.person@gmail.com");
    expect(await connector.createNewMailTrigger({ userId: "user_1", connectedAccountId: "ca_123" })).toEqual({ triggerId: "ti_1", type: "webhook", fallbackReason: null });
    await connector.removeConnection("ca_123");
    expect(sent.map((request) => `${request.method} ${request.url.slice(BASE.length)}`)).toEqual([
      "GET /connected_accounts/ca_123",
      "POST /tools/execute/GMAIL_GET_PROFILE",
      "POST /trigger_instances/GMAIL_NEW_GMAIL_MESSAGE/upsert",
      "DELETE /connected_accounts/ca_123?revoke_on_delete=true",
    ]);
    expect(sent[1]!.body).toEqual({ user_id: "user_1", connected_account_id: "ca_123", arguments: { user_id: "me" } });
    expect(sent[2]!.body).toEqual({ connected_account_id: "ca_123", user_id: "user_1", trigger_config: {} });
  });

  it("turns Composio's errors into plain failures and never guesses an address", async () => {
    const failing = fakeComposio({ link: { status: 404, json: { error: { message: "Auth config not found", status: 404 } } }, profile: { json: { successful: true, data: { messagesTotal: 3 } } } });
    await expect(failing.connector.createLink({ userId: "u", callbackUrl: "https://a/b" })).rejects.toThrow(new ConnectorError("Composio POST /connected_accounts/link failed: Auth config not found", 404));
    expect(await failing.connector.mailboxAddress({ userId: "u", connectedAccountId: "ca_123" })).toBeNull();
    const refused = fakeComposio({ profile: { json: { successful: false, error: "scope missing" } }, link: { json: { link_token: "x" } }, trigger: { json: {} } });
    await expect(refused.connector.mailboxAddress({ userId: "u", connectedAccountId: "ca_123" })).rejects.toThrow(/GMAIL_GET_PROFILE failed: scope missing/);
    await expect(refused.connector.createLink({ userId: "u", callbackUrl: "https://a/b" })).rejects.toThrow(/did not return a sign-in link/);
    await expect(refused.connector.createNewMailTrigger({ userId: "u", connectedAccountId: "ca_123" })).rejects.toThrow(/did not return a trigger id/);
  });
});

describe("the connection flow", () => {
  const start = (connector: MailboxConnector, userId = USER) => beginConnection(db, connector, { userId, appOrigin: "https://app.example" });
  const finish = (connector: MailboxConnector, attemptId: string | null, overrides: Partial<{ userId: string; status: string | null; connectedAccountId: string | null }> = {}) =>
    completeConnection(db, connector, { userId: USER, attemptId, status: "success", connectedAccountId: "ca_123", ...overrides });

  it("sends the person to Composio with a return address that names the attempt, not the connection", async () => {
    const { connector, sent } = fakeComposio();
    const started = await start(connector);
    expect(started.redirectUrl).toBe("https://connect.composio.dev/link/lt");
    expect(sent[1]!.body).toMatchObject({ user_id: USER, callback_url: `https://app.example/api/accounts/connect/composio/callback?attempt=${started.attemptId}` });
    const [attempt] = await db.query("select * from mailbox_connect_attempts");
    expect(attempt).toMatchObject({ id: started.attemptId, user_id: USER, provider: "composio", connected_account_id: "ca_123", status: "pending" });
    expect(attempt.expires_at.getTime() - attempt.created_at.getTime()).toBe(CONNECT_ATTEMPT_TTL_MS);
  });

  it("records the mailbox with the connection id and creates the new-mail trigger", async () => {
    const { connector } = fakeComposio();
    const { attemptId } = await start(connector);
    const outcome = await finish(connector, attemptId);
    expect(outcome).toMatchObject({ ok: true, email: "real.person@gmail.com", created: true, trigger: { type: "webhook" }, warning: null });
    const mailboxes = await listMailboxes(db, USER);
    expect(mailboxes).toHaveLength(2);
    const connected = mailboxes.find((mailbox) => mailbox.provider === "composio")!;
    expect(connected).toMatchObject({ email: "real.person@gmail.com", externalId: "ca_123", status: "active", role: "owner" });
    expect((await db.query("select user_id, external_id from mail_accounts where id = $1", [connected.id]))[0]).toEqual({ user_id: USER, external_id: "ca_123" });
    expect((await latestConnections(db, USER))[connected.id]).toMatchObject({ status: "connected", triggerId: "ti_1", triggerType: "webhook", error: null });
    expect(await listMailboxes(db, OTHER_USER)).toHaveLength(1);
    // No credential of any kind was stored.
    const [dump] = await db.query("select string_agg(t::text, ' ') as text from (select * from mail_accounts) t");
    expect(dump.text).not.toMatch(/password|token/i);
  });

  it("accepts a return once only", async () => {
    const { connector } = fakeComposio();
    const { attemptId } = await start(connector);
    expect((await finish(connector, attemptId)).ok).toBe(true);
    expect(await finish(connector, attemptId)).toEqual({ ok: false, reason: "attempt" });
    expect(await db.query("select 1 from mail_accounts where provider = 'composio'")).toHaveLength(1);
  });

  it("refuses a return for another person's attempt, an unknown attempt and an expired one", async () => {
    const { connector, sent } = fakeComposio();
    const { attemptId } = await start(connector);
    const before = sent.length;
    expect(await finish(connector, attemptId, { userId: OTHER_USER })).toEqual({ ok: false, reason: "attempt" });
    expect(await finish(connector, "conn_invented")).toEqual({ ok: false, reason: "attempt" });
    expect(await finish(connector, null)).toEqual({ ok: false, reason: "attempt" });
    await db.query("update mailbox_connect_attempts set expires_at = now() - interval '1 minute'");
    expect(await finish(connector, attemptId)).toEqual({ ok: false, reason: "attempt" });
    expect(sent).toHaveLength(before); // Composio was not even asked
    expect(await db.query("select 1 from mail_accounts where provider = 'composio'")).toHaveLength(0);
  });

  it("refuses a return that names a different connection than the one started (the query string is not proof)", async () => {
    const { connector, sent } = fakeComposio();
    const { attemptId } = await start(connector);
    const before = sent.length;
    expect(await finish(connector, attemptId, { connectedAccountId: "ca_someone_elses" })).toEqual({ ok: false, reason: "mismatch" });
    expect(sent).toHaveLength(before);
    expect((await db.query("select status from mailbox_connect_attempts"))[0].status).toBe("failed");
    // The attempt is spent: it cannot be retried with the right id afterwards.
    expect(await finish(connector, attemptId)).toEqual({ ok: false, reason: "attempt" });
  });

  it("saves nothing when access was declined, the connection is not active, it is not Gmail, or the address is unknown", async () => {
    const cases: [Answers, Partial<{ status: string | null }>, string][] = [
      [{}, { status: "failed" }, "declined"],
      [{}, { status: null }, "declined"],
      [{ account: { json: { id: "ca_123", status: "INITIATED", toolkit: { slug: "gmail" } } } }, {}, "inactive"],
      [{ account: { json: { id: "ca_123", status: "ACTIVE", toolkit: { slug: "slack" } } } }, {}, "inactive"],
      [{ account: { json: { id: "ca_123", status: "ACTIVE" } } }, {}, "inactive"], // does not say it is Gmail
      [{ profile: { json: { successful: true, data: {} } } }, {}, "address"],
      [{ account: { status: 500, json: { error: { message: "boom" } } } }, {}, "provider"],
    ];
    for (const [answers, overrides, reason] of cases) {
      const { connector } = fakeComposio(answers);
      const { attemptId } = await start(connector);
      expect(await finish(connector, attemptId, overrides), reason).toEqual({ ok: false, reason });
    }
    expect(await db.query("select 1 from mail_accounts where provider = 'composio'")).toHaveLength(0);
    expect((await db.query("select distinct status from mailbox_connect_attempts")).map((row) => row.status)).toEqual(["failed"]);
  });

  it("keeps the mailbox but marks it when the new-mail trigger cannot be created", async () => {
    const { connector } = fakeComposio({ trigger: { status: 400, json: { error: { message: "No webhook URL set for the project" } } } });
    const { attemptId } = await start(connector);
    const outcome = await finish(connector, attemptId);
    expect(outcome).toMatchObject({ ok: true, trigger: null });
    expect(outcome.ok && outcome.warning).toMatch(/No webhook URL set/);
    const [row] = await db.query("select id, status from mail_accounts where provider = 'composio'");
    expect(row.status).toBe("needs_trigger");
    expect((await latestConnections(db, USER))[row.id]).toMatchObject({ status: "connected", triggerId: null, error: expect.stringMatching(/No webhook URL set/) });
  });

  it("reconnecting the same address refreshes the connection id; someone else's address is refused", async () => {
    const first = fakeComposio();
    await finish(first.connector, (await start(first.connector)).attemptId);
    const again = fakeComposio({ link: { json: { redirect_url: "https://connect.composio.dev/link/2", connected_account_id: "ca_456" } } });
    const outcome = await completeConnection(db, again.connector, { userId: USER, attemptId: (await start(again.connector)).attemptId, status: "success", connectedAccountId: "ca_456" });
    expect(outcome).toMatchObject({ ok: true, created: false });
    expect(await db.query("select external_id from mail_accounts where provider = 'composio'")).toEqual([{ external_id: "ca_456" }]);

    const theirs = fakeComposio({ link: { json: { redirect_url: "https://connect.composio.dev/link/3", connected_account_id: "ca_789" } } });
    const attempt = await beginConnection(db, theirs.connector, { userId: OTHER_USER, appOrigin: "https://app.example" });
    expect(await completeConnection(db, theirs.connector, { userId: OTHER_USER, attemptId: attempt.attemptId, status: "success", connectedAccountId: "ca_789" })).toEqual({ ok: false, reason: "taken" });
    // The access just granted is given back, and only that one.
    expect(theirs.sent.filter((request) => request.method === "DELETE").map((request) => request.url)).toEqual([`${BASE}/connected_accounts/ca_789?revoke_on_delete=true`]);
    expect(await listMailboxes(db, OTHER_USER)).toHaveLength(1);
    expect(await db.query("select external_id from mail_accounts where provider = 'composio'")).toEqual([{ external_id: "ca_456" }]);
  });
});

describe("the routes", () => {
  it("offer nothing without COMPOSIO_API_KEY", async () => {
    vi.stubEnv("COMPOSIO_API_KEY", "");
    expect(composioConfigured()).toBe(false);
    expect(composioConfigured({ COMPOSIO_API_KEY: "k" })).toBe(true);
    expect((await call(begin, { method: "POST" })).status).toBe(503);
    const back = await call(callback, { url: "/api/accounts/connect/composio/callback?attempt=x&status=success&connected_account_id=ca_1" });
    expect(back.headers.get("location")).toBe("/accounts?connect=unavailable");
    expect((await call(begin, { method: "POST", as: "nobody" })).status).toBe(401);
  });

  it("run the whole flow: start, return, select the new mailbox, check it, remove it at Composio too", async () => {
    vi.stubEnv("COMPOSIO_API_KEY", "key-abc");
    vi.stubEnv("APP_URL", "https://app.example");
    const composio = fakeComposio();
    vi.stubGlobal("fetch", composio.fetcher);

    const started = await call(begin, { method: "POST" });
    expect(started.json).toEqual({ ok: true, redirectUrl: "https://connect.composio.dev/link/lt" });
    const callbackUrl = new URL(composio.sent.find((request) => request.url.endsWith("/connected_accounts/link"))!.body.callback_url);
    expect(callbackUrl.origin).toBe("https://app.example");

    // Someone else, signed in, opening the return address gets nowhere.
    const hijack = await call(callback, { as: "other", url: `${callbackUrl.pathname}${callbackUrl.search}&status=success&connected_account_id=ca_123` });
    expect(hijack.headers.get("location")).toBe("/accounts?connect=attempt");
    // Signed out: back to sign-in.
    const signedOut = await call(callback, { as: { token: "gone" }, url: `${callbackUrl.pathname}${callbackUrl.search}&status=success&connected_account_id=ca_123` });
    expect(signedOut.headers.get("location")).toBe("/login?next=%2Faccounts");

    const back = await call(callback, { url: `${callbackUrl.pathname}${callbackUrl.search}&status=success&connected_account_id=ca_123` });
    expect(back.headers.get("location")).toBe("/accounts?connect=done");
    const [mailbox] = await db.query("select id, email from mail_accounts where provider = 'composio'");
    expect(mailbox.email).toBe("real.person@gmail.com");
    expect((await findSession(db, tokenFor("web")))?.mailbox).toMatchObject({ id: mailbox.id, provider: "composio" });

    expect((await call(check, { method: "POST", params: { id: mailbox.id } })).json).toMatchObject({ ok: true, status: "active", checked: true });
    expect((await call(check, { method: "POST", params: { id: ACCOUNT } })).json).toMatchObject({ checked: false });
    expect((await call(check, { method: "POST", as: "other", params: { id: mailbox.id } })).status).toBe(404);

    const removed = await call(removeMailbox, { method: "DELETE", params: { id: mailbox.id }, body: { confirm: "real.person@gmail.com" } });
    expect(removed.json).toMatchObject({ ok: true, providerNote: null });
    expect(composio.sent.at(-1)).toMatchObject({ method: "DELETE", url: `${BASE}/connected_accounts/ca_123?revoke_on_delete=true` });
    expect(await db.query("select 1 from mail_accounts where provider = 'composio'")).toHaveLength(0);
  });

  it("marks a mailbox disconnected when Composio says the connection is no longer active", async () => {
    vi.stubEnv("COMPOSIO_API_KEY", "key-abc");
    await db.query("insert into mail_accounts (id, user_id, provider, email, external_id) values ('acct_real', $1, 'composio', 'real@gmail.com', 'ca_9')", [USER]);
    vi.stubGlobal("fetch", fakeComposio({ account: { json: { id: "ca_9", status: "EXPIRED", toolkit: { slug: "gmail" }, status_reason: "Token revoked" } } }).fetcher);
    expect((await call(check, { method: "POST", params: { id: "acct_real" } })).json).toMatchObject({ status: "disconnected", detail: "Token revoked" });
    expect((await db.query("select status from mail_accounts where id = 'acct_real'"))[0].status).toBe("disconnected");
    // Working again: back to active.
    vi.stubGlobal("fetch", fakeComposio().fetcher);
    expect((await call(check, { method: "POST", params: { id: "acct_real" } })).json).toMatchObject({ status: "active" });
  });

  it("does not start a connection in production without APP_URL (the return address never comes from a header)", async () => {
    vi.stubEnv("COMPOSIO_API_KEY", "key-abc");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_URL", "");
    const composio = fakeComposio();
    vi.stubGlobal("fetch", composio.fetcher);
    expect((await call(begin, { method: "POST" })).status).toBe(503);
    expect(composio.sent).toHaveLength(0);
  });
});
