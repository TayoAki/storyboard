import { createHmac } from "node:crypto";
import { listMailboxes, type Db } from "@app/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as callback } from "@/app/api/accounts/connect/composio/callback/route";
import { POST as begin } from "@/app/api/accounts/connect/composio/route";
import { GET as health } from "@/app/api/health/route";
import { POST as ingest } from "@/app/api/ingest/composio/route";
import { composioConnector } from "@/lib/connect/composio";
import { ensureNotices, forgetNoticeSecret, noticeSecret } from "@/lib/connect/notices";
import { USER, call, reset, setupDb } from "./helpers";

/** Connecting Outlook and hearing of its new mail, with `fetch` stubbed. What both services share is tested in connect-composio.test.ts. */
let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => { forgetNoticeSecret(); return reset(db); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
afterAll(() => db.close());

const BASE = "https://backend.composio.dev/api/v3.1";
type Sent = { at: string; body: any };
const HERE = "https://app.example/api/ingest/composio";
let notices: { webhook_url: string; secret: string }[];
beforeEach(() => { notices = []; });
function fakeComposio(me: unknown = { mail: "Real.Person@contoso.test", userPrincipalName: "rp@contoso.onmicrosoft.test" }, toolkit = "outlook") {
  const sent: Sent[] = [];
  const fetcher = async (url: string, init?: RequestInit) => {
    const at = `${init?.method ?? "GET"} ${url.slice(BASE.length)}`;
    sent.push({ at, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (at.startsWith("GET /auth_configs")) return Response.json({ items: [{ id: "ac_gmail", name: "inbox-app gmail", status: "ENABLED", toolkit: { slug: "gmail" } }] });
    if (at === "POST /auth_configs") return Response.json({ auth_config: { id: "ac_outlook" } });
    if (at === "POST /connected_accounts/link") return Response.json({ redirect_url: "https://connect.composio.dev/link/o", connected_account_id: "ca_o" });
    if (at === "GET /connected_accounts/ca_o") return Response.json({ id: "ca_o", status: "ACTIVE", toolkit: { slug: toolkit } });
    if (at === "POST /tools/execute/proxy") return Response.json({ status: 200, data: me });
    if (at === "POST /trigger_instances/OUTLOOK_MESSAGE_TRIGGER/upsert") return Response.json({ trigger_id: "ti_o", type: "webhook" });
    if (at.startsWith("GET /webhook_subscriptions")) return Response.json({ items: notices });
    if (at === "POST /webhook_subscriptions") { notices.push({ webhook_url: JSON.parse(String(init!.body)).webhook_url, secret: "theirs" }); return Response.json(notices.at(-1), { status: 201 }); }
    return Response.json({ error: { message: `unexpected ${at}` } }, { status: 500 });
  };
  return { sent, fetcher };
}
async function connect(composio = fakeComposio()) {
  vi.stubEnv("COMPOSIO_API_KEY", "key-abc");
  vi.stubEnv("APP_URL", "https://app.example");
  vi.stubGlobal("fetch", composio.fetcher);
  const started = await call(begin, { method: "POST", body: { service: "outlook" } });
  expect(started.json).toEqual({ ok: true, redirectUrl: "https://connect.composio.dev/link/o" });
  const back = new URL(composio.sent.find((request) => request.at.endsWith("/link"))!.body.callback_url);
  return (await call(callback, { url: `${back.pathname}${back.search}&status=success&connected_account_id=ca_o` })).headers.get("location");
}

describe("connecting Outlook", () => {
  it("asks for Outlook, asks Microsoft whose mailbox it is, and watches its inbox", async () => {
    const composio = fakeComposio();
    expect(await connect(composio)).toBe("/accounts?connect=done");
    expect(composio.sent.find((request) => request.at === "POST /auth_configs")!.body).toEqual({ toolkit: { slug: "outlook" }, auth_config: { type: "use_composio_managed_auth", name: "inbox-app outlook" } });
    expect(composio.sent.find((request) => request.at.endsWith("/link"))!.body).toMatchObject({ auth_config_id: "ac_outlook", user_id: USER });
    expect(composio.sent.find((request) => request.at.endsWith("/proxy"))!.body).toMatchObject({ user_id: USER, connected_account_id: "ca_o", endpoint: "https://graph.microsoft.com/v1.0/me", method: "GET" });
    expect((await listMailboxes(db, USER)).find((mailbox) => mailbox.externalId === "ca_o")).toMatchObject({ provider: "composio_outlook", email: "real.person@contoso.test", status: "active" });
  });

  it("refuses a connection to another service, and a service it does not know", async () => {
    expect(await connect(fakeComposio(undefined, "gmail"))).toBe("/accounts?connect=inactive");
    expect((await call(begin, { method: "POST", body: { service: "constructor" } })).status).toBe(400);
  });

  it("takes the sign-in name only when it is an address", async () => {
    const address = (me: unknown) => composioConnector({ apiKey: "k", fetch: fakeComposio(me).fetcher }).mailboxAddress({ userId: "u", connectedAccountId: "ca_o", toolkit: "outlook" });
    expect(await address({ mail: null, userPrincipalName: "Ana@outlook.test" })).toBe("ana@outlook.test");
    expect(await address({ mail: null, userPrincipalName: "ana_x.test#EXT#@y.test" })).toBeNull();
    expect(await address({})).toBeNull();
  });
});

describe("new mail in Outlook", () => {
  const deliver = (slug: string, account = "ca_o", id = "evt_1") => {
    const body = { type: "composio.trigger.message", metadata: { trigger_slug: slug, connected_account_id: account }, data: { id: "moves=", event_type: "created" } };
    const sentAt = String(Math.floor(Date.now() / 1000));
    const signature = `v1,${createHmac("sha256", "whs").update(`${id}.${sentAt}.${JSON.stringify(body)}`).digest("base64")}`;
    return ingest(new Request("https://app.example/api/ingest/composio", { method: "POST", body: JSON.stringify(body), headers: { "webhook-id": id, "webhook-timestamp": sentAt, "webhook-signature": signature } }));
  };
  const jobs = () => db.query("select type, payload from jobs where type in ('mail-arrived', 'process-message') order by id");

  it("is handed to the worker once, and only for the service the mailbox is at", async () => {
    vi.stubEnv("COMPOSIO_WEBHOOK_SECRET", "whs");
    await db.query("insert into mail_accounts (id, user_id, provider, email, external_id) values ('acct_o', $1, 'composio_outlook', 'o@contoso.test', 'ca_o'), ('acct_g', $1, 'composio', 'g@gmail.test', 'ca_g')", [USER]);
    await deliver("GMAIL_NEW_GMAIL_MESSAGE");
    await deliver("OUTLOOK_MESSAGE_TRIGGER", "ca_g");
    await deliver("OUTLOOK_MESSAGE_TRIGGER", "ca_unknown");
    await deliver("SOMETHING_ELSE");
    expect(await jobs()).toEqual([]);
    for (let time = 0; time < 2; time++) expect((await deliver("OUTLOOK_MESSAGE_TRIGGER")).status).toBe(200);
    expect(await jobs()).toMatchObject([{ type: "mail-arrived", payload: { accountId: "acct_o", messageId: "moves=", eventId: "evt_1" } }]);
    await deliver("GMAIL_NEW_GMAIL_MESSAGE", "ca_g", "evt_2");
    expect((await jobs()).map((job) => job.type)).toEqual(["mail-arrived", "process-message"]);
  });
});

describe("where notices of new mail go", () => {
  const env = { COMPOSIO_API_KEY: "k", APP_URL: "https://app.example" };
  it("is told to Composio with the first mailbox, and only then", async () => {
    const composio = fakeComposio();
    expect(await connect(composio)).toBe("/accounts?connect=done");
    expect(notices.map((entry) => entry.webhook_url)).toEqual([HERE]);
    expect(composio.sent.find((request) => request.at === "POST /webhook_subscriptions")!.body).toEqual({ webhook_url: HERE, enabled_events: ["composio.trigger.message"], version: "V3" });
    expect(await ensureNotices(env, composio.fetcher)).toBeNull();
    expect(notices).toHaveLength(1);
  });
  it("is never taken from another app, and the mailbox then says what is wrong", async () => {
    notices = [{ webhook_url: "https://other.example/hook", secret: "other" }];
    expect(await connect()).toBe("/accounts?connect=no_trigger");
    expect(notices).toHaveLength(1);
    expect(await ensureNotices({ ...env, APP_URL: "http://localhost:3000" }, fakeComposio().fetcher)).toMatch(/https/);
  });
  it("gives the secret from Composio, for our address only, and does not ask for it each time", async () => {
    const composio = fakeComposio();
    notices = [{ webhook_url: "https://other.example/hook", secret: "other" }];
    expect(await noticeSecret(env, composio.fetcher, 0)).toBeNull();
    notices.push({ webhook_url: HERE, secret: "ours" });
    expect(await noticeSecret(env, composio.fetcher, 1000)).toBeNull();
    expect(await noticeSecret(env, composio.fetcher, 60_000)).toBe("ours");
    expect(await noticeSecret(env, composio.fetcher, 120_000)).toBe("ours");
    expect(composio.sent).toHaveLength(2);
    expect(await noticeSecret({ ...env, COMPOSIO_WEBHOOK_SECRET: "by hand" }, composio.fetcher)).toBe("by hand");
    expect(await noticeSecret({}, composio.fetcher)).toBeNull();
  });
});

describe("the health address", () => {
  const ask = async (query = "") => (await health(new Request(`https://app.example/api/health${query}`))).status;
  it("says so when work is left lying, but only to somebody who asks strictly", async () => {
    await db.query("delete from jobs");
    await db.query("insert into jobs (type, key, run_at) values ('later', 'later', now() + interval '1 day')");
    expect(await ask("?strict=1")).toBe(200);
    await db.query("insert into jobs (type, key, run_at) values ('late', 'late', now() - interval '20 minutes')");
    expect([await ask(), await ask("?strict=1")]).toEqual([200, 503]);
  });
});
