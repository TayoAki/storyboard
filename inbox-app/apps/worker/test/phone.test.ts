import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import { isPushUrl } from "@app/core";
import { addDevice, encryptPush, getNotifySettings, listChannels, listDevices, listNotifications, newEncryptionKey, pushPublicKey, queueTest, removeDevice, runUntilEmpty, setNotifyFetch, type Db } from "@app/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT, addRule, deliver, engineFor, fakePlanner, handlersFor, reset, setupDb } from "./harness";

/** A browser as far as notifications go: it has keys and can read what was encrypted for it. No real push service was used. */
function browser(name: string) {
  const ecdh = createECDH("prime256v1");
  const point = ecdh.generateKeys();
  const auth = randomBytes(16);
  const endpoint = `https://fcm.googleapis.com/fcm/send/${name}`;
  const derive = (key: Buffer, salt: Buffer, info: Buffer, length: number) => Buffer.from(hkdfSync("sha256", key, salt, info, length));
  const read = (body: Uint8Array) => {
    const bytes = Buffer.from(body);
    const [salt, theirs, sealed] = [bytes.subarray(0, 16), bytes.subarray(21, 86), bytes.subarray(86)];
    const shared = derive(ecdh.computeSecret(theirs), auth, Buffer.concat([Buffer.from("WebPush: info\0"), point, theirs]), 32);
    const open = createDecipheriv("aes-128-gcm", derive(shared, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16), derive(shared, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
    open.setAuthTag(sealed.subarray(-16));
    const text = Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()]);
    expect(text.at(-1)).toBe(2);
    return JSON.parse(text.subarray(0, -1).toString());
  };
  return { endpoint, read, subscription: { endpoint, keys: { p256dh: point.toString("base64url"), auth: auth.toString("base64url") } } };
}

type Call = { url: string; body: Uint8Array; headers: Record<string, string> };
let db: Db;
let calls: Call[] = [];
let answer: (call: Call) => Response;
beforeAll(async () => { db = await setupDb(); });
afterAll(() => db.close());
beforeEach(async () => {
  await reset(db);
  vi.stubEnv("APP_ENCRYPTION_KEY", newEncryptionKey());
  vi.stubEnv("APP_URL", "https://inbox.example.com");
  for (const id of ["ses_1", "ses_2"]) await db.query("insert into sessions (id, user_id, token_hash, method, expires_at) values ($1, 'user_test', $1, 'dev', now() + interval '1 day')", [id]);
  calls = [];
  answer = () => new Response(null, { status: 201 });
  setNotifyFetch(async (url, init) => {
    const call = { url, body: init.body as Uint8Array, headers: init.headers as Record<string, string> };
    calls.push(call);
    return answer(call);
  });
});
afterEach(() => { setNotifyFetch(null); vi.unstubAllEnvs(); });

const drain = () => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner())), { backoffSeconds: 0 });
async function turnOn(one: ReturnType<typeof browser>, sessionId = "ses_1", approvals = false): Promise<string> {
  const made = await addDevice(db, { accountId: ACCOUNT, userId: "user_test", sessionId, label: "Chrome on Android", subscription: one.subscription, approvals });
  if (!made.ok) throw new Error(made.error);
  return made.channelId;
}
const email = (subject: string) => deliver(db, { from: "dana@acme.test", subject, body: "The secret text of the email" });
const rule = (channelId: string) => addRule(db, { name: "Clients", conditions: { from: "dana@acme.test" }, actions: [{ type: "notify", params: { channelId } }] });
const outcome = async () => (await listNotifications(db, ACCOUNT)).items.map((item) => item.status);

describe("encryption", () => {
  it("gives the example in RFC 8291, appendix A", () => {
    const body = encryptPush(
      { endpoint: "", p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" }, "When I grow up, I want to be a watermelon",
      { salt: Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url"), privateKey: Buffer.from("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", "base64url") },
    );
    expect(body.toString("base64url")).toBe("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
  });
  it("is only ever sent to a browser maker's own server", () => {
    for (const good of ["https://fcm.googleapis.com/fcm/send/a", "https://web.push.apple.com/Qx", "https://updates.push.services.mozilla.com/wpush/v2/g", "https://wns2-par02p.notify.windows.com/w/?token=a"]) expect(isPushUrl(good), good).toBe(true);
    for (const bad of ["http://fcm.googleapis.com/a", "https://fcm.googleapis.com.evil.test/a", "https://fcm.googleapis.com:444/a", "https://a@fcm.googleapis.com/a", "https://evil.test/push.apple.com", "https://push.apple.com.evil.test/", "https://169.254.169.254/", "https://localhost/"]) expect(isPushUrl(bad), bad).toBe(false);
  });
});

describe("notifications on a person's devices", () => {
  it("reach every device, signed and encrypted, without the text of the email", async () => {
    const [phone, laptop] = [browser("phone"), browser("laptop")];
    const channelId = await turnOn(phone);
    expect(await turnOn(laptop, "ses_2")).toBe(channelId);
    await turnOn(laptop, "ses_2");
    await rule(channelId);
    await email("Offer for the shelves");
    await drain();
    expect(calls.map((call) => call.url).sort()).toEqual([laptop.endpoint, phone.endpoint]);
    const call = calls.find((one) => one.url === phone.endpoint)!;
    const message = phone.read(call.body);
    expect(message).toMatchObject({ title: "New email", path: "/" });
    expect(message.body).toContain("Offer for the shelves");
    expect(message.body).toContain("Clients");
    expect(message.body).not.toContain("secret text");

    const [, head, claims, seal, key] = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(call.headers.authorization!)!;
    expect(key).toBe(pushPublicKey());
    const point = Buffer.from(key!, "base64url");
    const publicKey = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") } });
    expect(verify("sha256", Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(seal!, "base64url"))).toBe(true);
    expect(JSON.parse(Buffer.from(claims!, "base64url").toString())).toMatchObject({ aud: "https://fcm.googleapis.com", sub: "https://inbox.example.com" });
    expect(await outcome()).toEqual(["sent"]);
    const stored = JSON.stringify([await db.query("select * from push_devices"), await db.query("select * from jobs")]);
    expect(stored).not.toContain("googleapis");
    expect(stored).not.toContain(phone.subscription.keys.auth);
  });

  it("forgets a browser that switched them off, and piles nothing up when none is left", async () => {
    const [phone, laptop] = [browser("phone"), browser("laptop")];
    const channelId = await turnOn(phone);
    await turnOn(laptop, "ses_2");
    await rule(channelId);
    answer = (call) => new Response(null, { status: call.url === phone.endpoint ? 410 : 201 });
    await email("One");
    await drain();
    expect(await outcome()).toEqual(["sent"]);
    expect((await listDevices(db, channelId)).map((device) => device.lastOkAt !== null)).toEqual([true]);

    await removeDevice(db, ACCOUNT, "user_test", { endpoint: laptop.endpoint });
    calls = [];
    await email("Two");
    await drain();
    expect(calls).toHaveLength(0);
    expect((await outcome()).sort()).toEqual(["cancelled", "sent"]);
  });

  it("stop with the session, and with the person's place in the mailbox", async () => {
    const channelId = await turnOn(browser("phone"));
    await turnOn(browser("laptop"), "ses_2");
    await db.query("delete from sessions where id = 'ses_1'");
    expect(await listDevices(db, channelId)).toHaveLength(1);
    await db.query("update sessions set expires_at = now() - interval '1 second'");
    await queueTest(db, ACCOUNT, channelId);
    await drain();
    expect(calls).toHaveLength(0);
    await db.query("update notify_channels set linked_user_id = null where id = $1", [channelId]);
    expect(await db.query("select 1 from push_devices")).toHaveLength(0);
    expect((await listChannels(db, ACCOUNT))[0]).toMatchObject({ status: "paused", pausedReason: "The person whose devices these were no longer works in this mailbox." });
  });

  it("belong to whoever uses the browser now", async () => {
    const phone = browser("shared");
    await turnOn(phone);
    await db.query("insert into users (id, email) values ('user_next', 'next@mycompany.test')");
    await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ('user_next', $1, 'member')", [ACCOUNT]);
    await db.query("insert into sessions (id, user_id, token_hash, method, expires_at) values ('ses_3', 'user_next', 'ses_3', 'dev', now() + interval '1 day')");
    expect((await addDevice(db, { accountId: ACCOUNT, userId: "user_next", sessionId: "ses_3", label: "Chrome", subscription: phone.subscription, approvals: false })).ok).toBe(true);
    expect(await db.query("select user_id from push_devices")).toEqual([{ user_id: "user_next" }]);
  });

  it("tell what waits for approval, unless that is told somewhere already, and work in a plan without chat", async () => {
    const phone = browser("phone");
    const channelId = await turnOn(phone, "ses_1", true);
    expect((await getNotifySettings(db, ACCOUNT)).reviewChannelId).toBe(channelId);
    await addRule(db, { name: "Answer", conditions: { from: "dana@acme.test" }, actions: [{ type: "reply", params: { body: "Thank you" } }] });
    await email("Question");
    await drain();
    expect(calls.length).toBeGreaterThan(0);
    expect(phone.read(calls[0]!.body)).toMatchObject({ title: "Waiting for your approval: send a reply", path: "/review" });
  });
});
