import { createECDH, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { newEncryptionKey, type Db } from "@app/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as coming from "@/app/api/meetings/coming/route";
import * as recordSettings from "@/app/api/meetings/record-settings/route";
import * as approvals from "@/app/api/phone/approvals/route";
import * as phone from "@/app/api/phone/route";
import * as rules from "@/app/api/phone/rules/route";
import manifest from "@/app/manifest";
import { classifyPath, INSTALL_FILES } from "@/lib/auth/policy";
import { addRule, ACCOUNT, call, callProxy, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => { await reset(db); vi.stubEnv("APP_ENCRYPTION_KEY", newEncryptionKey()); });
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.close());

const ecdh = createECDH("prime256v1");
const keys = { p256dh: ecdh.generateKeys().toString("base64url"), auth: randomBytes(16).toString("base64url") };
const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
const turnOn = (body: object = { subscription: { endpoint, keys } }, as?: "other") => call(phone.POST, { body, as });
const devices = () => db.query("select id, mail_account_id from push_devices");

describe("/api/phone", () => {
  it("turns a device on and off, and gives nothing back about its address", async () => {
    const answer = await turnOn();
    expect(answer).toMatchObject({ status: 200, json: { ok: true } });
    expect(await devices()).toHaveLength(1);
    expect((await call(phone.DELETE, { method: "DELETE", body: { endpoint }, as: "other" })).status).toBe(404);
    expect((await call(phone.DELETE, { method: "DELETE", body: { endpoint } })).status).toBe(200);
    expect(await devices()).toHaveLength(0);
  });
  it("refuses an address that is not a browser's, and a test without a device", async () => {
    for (const bad of ["https://evil.test/a", "http://127.0.0.1:5432/", "https://fcm.googleapis.com.evil.test/a"]) expect((await turnOn({ subscription: { endpoint: bad, keys } })).status, bad).toBe(400);
    expect((await turnOn({ subscription: { endpoint, keys: { ...keys, auth: "short" } } })).status).toBe(400);
    expect((await turnOn({ test: true })).status).toBe(404);
    expect(await devices()).toHaveLength(0);
  });
  it("chooses what is told there, for one's own devices only", async () => {
    const ruleId = await addRule(db, ACCOUNT, "Receipts");
    expect((await call(rules.PUT, { method: "PUT", body: { ruleId, on: true } })).status).toBe(404);
    await turnOn();
    expect((await call(rules.PUT, { method: "PUT", body: { ruleId, on: true } })).status).toBe(200);
    const [channel] = await db.query("select id from notify_channels where kind = 'push'");
    expect(JSON.stringify((await db.query("select actions from rules where id = $1", [ruleId]))[0].actions)).toContain(channel!.id);
    const told = async () => (await db.query("select review_channel_id from notify_settings where mail_account_id = $1", [ACCOUNT]))[0]!.review_channel_id;
    expect(await told()).toBe(channel!.id);
    await call(approvals.PUT, { method: "PUT", body: { on: false } });
    expect(await told()).toBeNull();
  });
});

describe("installing the app", () => {
  const folder = join(__dirname, "../public");
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((file) => file.isFile()).map((file) => `${file.parentPath}/${file.name}`.slice(folder.length));
  it("is open without signing in for exactly the files it takes", async () => {
    expect([...files, "/manifest.webmanifest"].sort()).toEqual([...INSTALL_FILES].sort());
    for (const path of INSTALL_FILES) expect((await callProxy({ path, as: "nobody" })).passed, path).toBe(true);
    for (const path of ["/icons", "/icons/other.png", "/sw.js/x", "/manifest.webmanifest/x"]) expect(classifyPath(path), path).not.toBe("exempt");
  });
  it("names icons and shortcuts that exist", () => {
    for (const icon of manifest().icons!) expect(files).toContain(icon.src);
    for (const shortcut of manifest().shortcuts!) expect(existsSync(join(__dirname, `../app${shortcut.url}/page.tsx`)), shortcut.url).toBe(true);
  });
  it("never stores a page with mail on the device", () => {
    const worker = readFileSync(join(folder, "sw.js"), "utf8");
    expect(worker.match(/\.(add|addAll|put)\(/g)).toEqual([".add("]);
    expect(worker).toContain("store.add(new Request(OFFLINE");
  });
});

describe("who records the calls", () => {
  const save = (bot: boolean) => call(recordSettings.PUT, { method: "PUT", body: { calls: "all", bot, notes: true, email: false, draft: true } });
  it("offers the notetaker only where it is set up, and then does not also ask the person", async () => {
    vi.stubEnv("RECALL_API_KEY", "");
    expect((await save(true)).status).toBe(400);
    vi.stubEnv("RECALL_API_KEY", "k");
    expect((await save(true)).status).toBe(200);
    expect(await db.query("select record_bot, record_bot_by from meeting_settings")).toEqual([{ record_bot: true, record_bot_by: "user_web" }]);
    expect((await call(coming.GET)).status).toBe(200);
  });
});
