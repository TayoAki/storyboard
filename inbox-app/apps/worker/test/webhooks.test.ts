import { WEBHOOK_EVENT_NAMES, WEBHOOK_PAUSE_AFTER, WEBHOOK_TRIES } from "@app/core";
import {
  bulkDecide, createWebhook, exportAccountData, getWebhook, getWebhookDelivery, listWebhookDeliveries, removeWebhook, resendDelivery, rotateWebhookSecret, sendWebhookTest, setOutboundTestNetwork, updateWebhook, verifyWebhook, webhookHeaders, type Db,
} from "@app/db";
import type { ServerResponse } from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { serve, type LocalServer, type Seen } from "../../../packages/db/test/local-https";
import { reachServers, toolCertificate } from "../../../packages/db/test/tool-server";
import { ACCOUNT, actionsFor, addRule, deliver, reset, setupDb } from "./harness";
import { drain } from "./tools-helpers";

let db: Db;
const open: LocalServer[] = [];
beforeAll(async () => void (db = await setupDb()));
beforeEach(() => reset(db));
afterEach(async () => { setOutboundTestNetwork(null); await Promise.all(open.splice(0).map((server) => server.close())); });
afterAll(() => db.close());

async function receiver(answer: (request: Seen, response: ServerResponse) => void = (_request, response) => response.end("ok")) {
  const server = await serve(toolCertificate, answer);
  open.push(server);
  reachServers(server.port);
  return { ...server, url: `https://hooks.example.com:${server.port}/in` };
}
async function hook(url: string, events: readonly string[] = WEBHOOK_EVENT_NAMES) {
  const made = await createWebhook(db, ACCOUNT, { name: "Mine", url, events: [...events] });
  if (!made.ok) throw new Error(made.error);
  return made;
}
const headersOf = (request: Seen) => request.headers as Record<string, string>;
const all = async (id: string) => (await listWebhookDeliveries(db, ACCOUNT, id)).deliveries;
const due = () => db.query("update jobs set run_at = now() where type = 'webhook-deliver' and status = 'queued'");

describe("what is sent", () => {
  it("tells what happened, signed, with nothing that was written in the email", async () => {
    const server = await receiver();
    const { id, secret } = await hook(server.url);
    await addRule(db, { name: "Receipts", conditions: { subject: "MARKSUBJECT" }, actions: [{ type: "label", params: { label: "MARKLABEL" } }, { type: "forward", params: { to: "marked@books.test" } }] });
    const messageId = await deliver(db, { from: "marksender@shop.test", subject: "MARKSUBJECT", body: "MARKBODY" });
    await drain(db);
    const forward = (await actionsFor(db, messageId))[1]!;
    await bulkDecide(db, ACCOUNT, [{ id: forward.id, decision: "reject" }]);
    await drain(db);
    const sent = server.seen.map((request) => JSON.parse(request.body));
    expect(sent.map((payload) => payload.type).sort()).toEqual(["action.done", "action.rejected", "action.waiting", "email.matched"]);
    expect(sent.find((payload) => payload.type === "action.rejected")).toMatchObject({ timestamp: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/), data: { actionId: forward.id, action: "forward", status: "rejected", ruleName: "Receipts" } });
    expect(server.seen.map((request) => request.body + JSON.stringify(request.headers)).join()).not.toMatch(/mark(subject|body|label|sender|ed)/i);
    for (const request of server.seen) {
      expect(verifyWebhook(secret, headersOf(request), request.body)).toBe(true);
      expect(verifyWebhook(secret, headersOf(request), request.body.replace("rule", "Rule"))).toBe(false);
      expect(verifyWebhook(secret, headersOf(request), request.body, new Date(Date.now() + 3_600_000))).toBe(false);
    }
    expect((await all(id)).every((entry) => entry.status === "delivered" && entry.attempts === 1)).toBe(true);
    expect(JSON.stringify(await exportAccountData(db, ACCOUNT))).not.toContain(secret);
  });

  it("only tells about chosen events, and nothing about another mailbox", async () => {
    const server = await receiver();
    await hook(server.url, ["action.failed"]);
    await db.query("insert into users (id, email) values ('u2', 'other@else.test')");
    await db.query("insert into mail_accounts (id, user_id, provider, email) values ('acct_else', 'u2', 'sandbox', 'other@else.test')");
    await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status, rule_name) values ('dx', 'acct_else', 'm', 't', 'a@b.test', 's', 'r', 'planned', 'Theirs')");
    await db.query("insert into actions_log (id, decision_id, position, type, tier, status, policy_reason) values ('ax', 'dx', 0, 'label', 1, 'failed', 'x')");
    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });
    await deliver(db, { from: "a@b.test", subject: "receipt", body: "x" });
    await drain(db);
    expect(server.seen).toEqual([]);
    expect(await db.query("select 1 from webhook_deliveries")).toEqual([]);
  });

  it("signs in the form the public specification gives", () => {
    const key = `whsec_${Buffer.from("an example of twenty-four bytes").toString("base64")}`;
    const headers = webhookHeaders([key], "msg_1", '{"a":1}', new Date(1_700_000_000_000));
    expect(headers).toMatchObject({ "webhook-id": "msg_1", "webhook-timestamp": "1700000000", "webhook-signature": expect.stringMatching(/^v1,[A-Za-z0-9+/]{43}=$/) });
    expect(verifyWebhook(key, headers, '{"a":1}', new Date(1_700_000_100_000))).toBe(true);
    expect(verifyWebhook(key, { ...headers, "webhook-id": "msg_2" }, '{"a":1}', new Date(1_700_000_100_000))).toBe(false);
  });
});

describe("when the other side does not answer well", () => {
  it("tries again with the same id, up to a limit, then gives up and can be sent again by hand", async () => {
    let good = false;
    const server = await receiver((_request, response) => { response.writeHead(good ? 204 : 500); response.end(good ? "" : "MARK oops\u202e"); });
    const { id } = await hook(server.url, ["email.matched"]);
    await addRule(db, { name: "R", conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });
    await deliver(db, { from: "a@b.test", subject: "receipt", body: "x" });
    for (let n = 0; n < WEBHOOK_TRIES + 3; n++) { await drain(db); await due(); }
    expect(server.seen).toHaveLength(WEBHOOK_TRIES);
    expect(new Set(server.seen.map((request) => headersOf(request)["webhook-id"])).size).toBe(1);
    expect(new Set(server.seen.map((request) => request.body)).size).toBe(1);
    const [delivery] = await all(id);
    expect(delivery).toMatchObject({ status: "failed", attempts: WEBHOOK_TRIES, lastStatus: 500, lastError: "It answered with status 500." });
    const { attempts } = (await getWebhookDelivery(db, ACCOUNT, delivery!.id))!;
    expect(attempts).toHaveLength(WEBHOOK_TRIES);
    expect(attempts[0]!.answer).toBe("MARK oops");
    good = true;
    expect(await resendDelivery(db, ACCOUNT, delivery!.id)).toEqual({ ok: true });
    await drain(db);
    expect((await all(id))[0]).toMatchObject({ status: "delivered", attempts: WEBHOOK_TRIES + 1 });
    expect(await resendDelivery(db, ACCOUNT, "whd_invented")).toMatchObject({ ok: false });
  });

  it("waits longer each time, and as long as it is asked to", async () => {
    const server = await receiver((_request, response) => { response.writeHead(429, { "retry-after": "900" }); response.end(); });
    const { id } = await hook(server.url, ["email.matched"]);
    await addRule(db, { name: "R", conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });
    await deliver(db, { from: "a@b.test", subject: "receipt", body: "x" });
    await drain(db);
    const [delivery] = await all(id);
    expect(delivery!.nextTryAt!.getTime() - Date.now()).toBeGreaterThan(880_000);
    await drain(db);
    expect(server.seen).toHaveLength(1);
  });

  it("is paused after many failures in a row, keeps what comes, and goes on when resumed", async () => {
    let good = false;
    const server = await receiver((_request, response) => { response.writeHead(good ? 200 : 503); response.end(); });
    const { id } = await hook(server.url, ["email.matched"]);
    await addRule(db, { name: "R", conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });
    for (let n = 0; n < WEBHOOK_PAUSE_AFTER + 3; n++) await deliver(db, { from: "a@b.test", subject: `receipt ${n}`, body: "x" });
    await drain(db);
    expect(server.seen).toHaveLength(WEBHOOK_PAUSE_AFTER);
    expect(await getWebhook(db, ACCOUNT, id)).toMatchObject({ status: "paused", pausedBy: "failures", waiting: WEBHOOK_PAUSE_AFTER + 3 });
    await due();
    await drain(db);
    expect(server.seen).toHaveLength(WEBHOOK_PAUSE_AFTER);
    good = true;
    // A test goes out although it is paused.
    expect(await sendWebhookTest(db, ACCOUNT, id)).toMatchObject({ ok: true });
    await drain(db);
    expect(JSON.parse(server.seen.at(-1)!.body).type).toBe("webhook.test");
    await db.query("update webhook_deliveries set created_at = now() - interval '2 days' where id = (select id from webhook_deliveries where status = 'queued' limit 1)");
    await updateWebhook(db, ACCOUNT, id, { paused: false });
    await drain(db);
    const now = await all(id);
    expect(now.filter((entry) => entry.status === "delivered")).toHaveLength(WEBHOOK_PAUSE_AFTER + 3);
    expect(now.filter((entry) => entry.status === "cancelled")).toHaveLength(1);
    expect(await getWebhook(db, ACCOUNT, id)).toMatchObject({ status: "active", failures: 0 });
  });

  it("stops at once on “gone”, never follows a redirect, and never calls an address inside", async () => {
    let status = 302;
    const server = await receiver((_request, response) => { response.writeHead(status, { location: "https://169.254.169.254/" }); response.end(); });
    const { id } = await hook(server.url, ["email.matched"]);
    await addRule(db, { name: "R", conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });
    await deliver(db, { from: "a@b.test", subject: "receipt", body: "x" });
    await drain(db);
    expect((await all(id))[0]).toMatchObject({ status: "queued", lastError: expect.stringContaining("redirect") });
    status = 410;
    await due();
    await drain(db);
    expect(await getWebhook(db, ACCOUNT, id)).toMatchObject({ status: "paused", pausedBy: "failures" });
    expect(server.seen).toHaveLength(2);
    // The name now points inside.
    setOutboundTestNetwork({ resolve: async () => [{ address: "10.0.0.7", family: 4 }], ports: [server.port] });
    await updateWebhook(db, ACCOUNT, id, { paused: false });
    await deliver(db, { from: "a@b.test", subject: "receipt", body: "x" });
    await drain(db);
    expect((await all(id))[0]).toMatchObject({ status: "failed", attempts: 1, lastError: expect.stringContaining("private") });
    expect(server.seen).toHaveLength(2);
  });

  it("sends a try again after the worker died in the middle of it", async () => {
    const server = await receiver();
    const { id } = await hook(server.url, ["email.matched"]);
    await sendWebhookTest(db, ACCOUNT, id);
    await db.query("update webhook_deliveries set status = 'sending', attempts = 1");
    await db.query("update jobs set attempts = 1 where type = 'webhook-deliver'");
    await drain(db);
    expect((await all(id))[0]).toMatchObject({ status: "delivered", attempts: 2 });
  });
});

describe("keys and settings", () => {
  it("signs with both keys for a day after a change", async () => {
    const server = await receiver();
    const { id, secret } = await hook(server.url);
    const next = await rotateWebhookSecret(db, ACCOUNT, id);
    if (!next.ok) throw new Error(next.error);
    const test = async () => { await sendWebhookTest(db, ACCOUNT, id); await drain(db); const last = server.seen.at(-1)!; return [secret, next.secret].map((key) => verifyWebhook(key, headersOf(last), last.body)); };
    expect(await test()).toEqual([true, true]);
    await db.query("update webhooks set old_secret_until = now() - interval '1 minute'");
    expect(await test()).toEqual([false, true]);
  });
  it("checks what is typed, and a removed webhook leaves nothing behind", async () => {
    for (const [input, field] of [[{ name: "", url: "https://a.example.com/", events: ["action.done"] }, "name"], [{ name: "X", url: "https://10.0.0.1/", events: ["action.done"] }, "url"], [{ name: "X", url: "https://a.example.com/", events: [] }, "events"], [{ name: "X", url: "https://a.example.com/", events: ["everything"] }, "events"]] as const) expect(await createWebhook(db, ACCOUNT, { ...input, events: [...input.events] })).toMatchObject({ ok: false, field });
    const server = await receiver();
    const { id } = await hook(server.url);
    await sendWebhookTest(db, ACCOUNT, id);
    expect(await sendWebhookTest(db, ACCOUNT, id)).toMatchObject({ ok: false, error: "A test is already on its way." });
    expect(await removeWebhook(db, "someone_else", id)).toBe(false);
    expect(await removeWebhook(db, ACCOUNT, id)).toBe(true);
    await drain(db);
    expect(server.seen).toEqual([]);
    expect(await db.query("select 1 from webhook_deliveries")).toEqual([]);
  });
});
