import { randomBytes } from "node:crypto";
import {
  blockDomain, blockedDomainsRuleId, createApiKey, createInvitation, createTwoStepChallenge, exportAccountData, getClosure, listAccountEvents, listSignIns, memberAccess, openDeviceNotices, REMOVED_TEXT, beginTwoStepSetup, enableTwoStep, findSession, hotp, totpStep, verifyApiKey, type Db,
} from "@app/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as devSignIn } from "@/app/api/auth/dev/route";
import { POST as makeKey } from "@/app/api/developers/keys/route";
import * as accountDelete from "@/app/api/account/delete/route";
import * as accountExport from "@/app/api/account/export/route";
import * as oneAccount from "@/app/api/accounts/[id]/route";
import * as apiKeys from "@/app/api/developers/keys/route";
import * as rotateKey from "@/app/api/developers/keys/[id]/rotate/route";
import * as apps from "@/app/api/security/apps/[id]/route";
import * as closure from "@/app/api/security/closure/route";
import * as domains from "@/app/api/security/domains/route";
import * as exporting from "@/app/api/security/export/route";
import * as keys from "@/app/api/security/keys/[id]/route";
import * as retention from "@/app/api/security/retention/route";
import * as preview from "@/app/api/security/retention/preview/route";
import * as runNow from "@/app/api/security/retention/run/route";
import * as sample from "@/app/api/security/sample/route";
import * as signIn from "@/app/api/security/sign-ins/[id]/route";
import * as trusted from "@/app/api/security/trusted/route";
import { POST as acceptInvite } from "@/app/api/team/invitations/accept/route";
import { deviceCookieName, challengeCookieName } from "@/lib/security/sign-in";
import { ACCOUNT, OTHER, OTHER_USER, OWNER, USER, addAction, call, callProxy, callThroughProxy, reset, setupDb, tokenFor } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.close());

const snapshot = async () => {
  const { exportedAt: _when, ...data } = (await exportAccountData(db, ACCOUNT))!;
  return JSON.stringify(data);
};
const joinAs = async (role: string) => {
  await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ($1, $2, $3) on conflict (user_id, mailbox_id) do update set role = excluded.role", [OTHER_USER, ACCOUNT, role]);
  await db.query("update sessions set selected_mailbox_id = $1 where user_id = $2", [ACCOUNT, OTHER_USER]);
};
const stale = () => db.query("update sessions set created_at = now() - interval '1 day'");
const old = async () => {
  const id = await addAction(db, ACCOUNT, { status: "applied" });
  await db.query("update decisions set created_at = now() - interval '200 days'");
  await db.query("update actions_log set applied_at = now() - interval '200 days'");
  return id;
};

describe("another person's ids", () => {
  it("are treated like invented ones, change nothing, and work for their owner", async () => {
    const key = await createApiKey(db, ACCOUNT, { name: "Private key", scopes: ["read"] });
    await db.query("insert into notify_channels (id, mail_account_id, kind, name, status, secret_enc, secret_hint) values ('ch_1', $1, 'slack', 'Private channel', 'active', 'x', 'y')", [ACCOUNT]);
    await db.query("insert into cold_email_allowed (id, mail_account_id, email, source) values ('allow_1', $1, 'private@mate.test', 'added')", [ACCOUNT]);
    await db.query("insert into tool_connections (id, mail_account_id, name, url) values ('tcn_1', $1, 'Private server', 'https://tools.example/x')", [ACCOUNT]);
    await db.query("insert into webhooks (id, mail_account_id, name, url, events, secret_enc, secret_hint) values ('wh_1', $1, 'Private hook', 'https://hooks.example/x', '{action.done}', 'x', 'y')", [ACCOUNT]);
    await db.query("insert into calendar_connections (id, mail_account_id, provider, label) values ('cc_1', $1, 'google', 'Private calendar')", [ACCOUNT]);
    const [seen] = await db.query("insert into sign_ins (user_id, kind, method, new_device) values ($1, 'signed_in', 'dev', true) returning id", [USER]);
    await blockDomain(db, { id: ACCOUNT, email: OWNER }, "private-noise.test");
    const attempts: { name: string; run: (as: "web" | "other" | "nobody", invented?: boolean) => ReturnType<typeof call> }[] = [
      { name: "sign-in", run: (as, invented) => call(signIn.POST, { as, params: { id: invented ? "999999999" : String(seen!.id) }, body: { mine: true } }) },
      { name: "key", run: (as, invented) => call(keys.DELETE, { as, method: "DELETE", params: { id: invented ? "invented" : key.key.id } }) },
      { name: "channel", run: (as, invented) => call(apps.DELETE, { as, method: "DELETE", params: { id: `channel:${invented ? "invented" : "ch_1"}` } }) },
      { name: "tool", run: (as, invented) => call(apps.DELETE, { as, method: "DELETE", params: { id: `tool:${invented ? "invented" : "tcn_1"}` } }) },
      { name: "webhook", run: (as, invented) => call(apps.DELETE, { as, method: "DELETE", params: { id: `webhook:${invented ? "invented" : "wh_1"}` } }) },
      { name: "calendar", run: (as, invented) => call(apps.DELETE, { as, method: "DELETE", params: { id: `calendar:${invented ? "invented" : "cc_1"}` } }) },
      { name: "mailbox", run: (as, invented) => call(apps.DELETE, { as, method: "DELETE", params: { id: `mailbox:${invented ? "invented" : ACCOUNT}` } }) },
      { name: "trusted", run: (as, invented) => call(trusted.DELETE, { as, method: "DELETE", body: { id: invented ? "invented" : "allow_1" } }) },
      { name: "domain", run: (as, invented) => call(domains.DELETE, { as, method: "DELETE", body: { domain: invented ? "invented.test" : "private-noise.test" } }) },
    ];
    const before = await snapshot();
    for (const { name, run } of attempts) {
      const [answer, invented, nobody] = [await run("other"), await run("other", true), await run("nobody")];
      expect([answer.status, answer.text], name).toEqual([404, invented.text]);
      expect(nobody.status, name).toBe(401);
    }
    expect(await snapshot()).toBe(before);
    expect(await openDeviceNotices(db, USER)).toHaveLength(1);
    for (const { name, run } of attempts) expect((await run("web")).status, name).toBe(name === "mailbox" ? 404 : 200); // a sandbox mailbox has no outside connection to end
    expect((await verifyApiKey(db, key.token)).ok).toBe(false);
    expect(await openDeviceNotices(db, USER)).toEqual([]);
    expect(await db.query("select 1 from rules where id = $1", [blockedDomainsRuleId(ACCOUNT)])).toEqual([]);
  });
});

describe("roles in a shared mailbox", () => {
  it("retention, trusted senders and blocked domains need an admin, with the proxy and without it", async () => {
    const calls = [
      [domains.POST, "POST", "/api/security/domains", { domain: "noise.test" }], [domains.PUT, "PUT", "/api/security/domains", undefined],
      [trusted.POST, "POST", "/api/security/trusted", { email: "a@noise.test" }],
      [retention.PUT, "PUT", "/api/security/retention", { kind: "decisions", enabled: false, days: 90 }],
      [preview.POST, "POST", "/api/security/retention/preview", { kind: "decisions", days: 90 }],
    ] as const;
    for (const role of ["viewer", "member"]) {
      await joinAs(role);
      for (const [handler, method, path, body] of calls) {
        expect((await callProxy({ path, method, as: "other" })).status, `${role} ${path}`).toBe(403);
        expect((await call(handler, { as: "other", method, body, need: "mailbox" })).status, `${role} ${path}`).toBe(403);
      }
    }
    await joinAs("admin");
    for (const [handler, method, path, body] of calls) expect((await callThroughProxy(handler, { path, method, as: "other", body } as any)).status, path).toBe(200);
  });

  it("a member revokes only their own key; an admin any; nobody but the owner ends the mailbox's connection", async () => {
    const key = await createApiKey(db, ACCOUNT, { name: "Owner's", scopes: ["read"] });
    await joinAs("member");
    expect((await call(keys.DELETE, { as: "other", method: "DELETE", params: { id: key.key.id } })).status).toBe(403);
    expect((await verifyApiKey(db, key.token)).ok).toBe(true);
    await db.query("update mail_accounts set provider = 'composio', external_id = 'ca_1' where id = $1", [ACCOUNT]);
    await joinAs("admin");
    expect((await call(apps.DELETE, { as: "other", method: "DELETE", params: { id: `mailbox:${ACCOUNT}` } })).status).toBe(403);
    expect((await call(keys.DELETE, { as: "other", method: "DELETE", params: { id: key.key.id } })).status).toBe(200);
    vi.stubEnv("COMPOSIO_API_KEY", "");
    const ended = await call(apps.DELETE, { method: "DELETE", params: { id: `mailbox:${ACCOUNT}` } });
    expect([ended.status, ended.json.note]).toEqual([200, expect.stringContaining("could not end the connection itself")]);
    expect((await db.query("select status from mail_accounts where id = $1", [ACCOUNT]))[0]!.status).toBe("disconnected");
  });
});

describe("a half-signed-in person and the team's ways in", () => {
  it("cannot make an API key or accept an invitation, by the proxy or past it", async () => {
    vi.stubEnv("APP_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
    const { secret } = await beginTwoStepSetup(db, OTHER_USER);
    const session = (await findSession(db, tokenFor("other")))!;
    expect((await enableTwoStep(db, { userId: OTHER_USER, sessionId: session.id, code: hotp(secret, totpStep(new Date())) })).ok).toBe(true);
    const challenge = (await createTwoStepChallenge(db, { userId: OTHER_USER, method: "dev" }))!.token;
    const invited = await createInvitation(db, (await memberAccess(db, USER, ACCOUNT))!, { role: "admin" });
    if (!invited.ok) throw new Error(invited.error);
    const token = Object.values(invited).find((value) => typeof value === "string" && value !== invited.id) as string;
    for (const [handler, path, body] of [[makeKey, "/api/developers/keys", { name: "x", scopes: ["read"] }], [acceptInvite, "/api/team/invitations/accept", { token }]] as const) {
      const cookie = `${challengeCookieName()}=${challenge}`;
      expect((await callProxy({ path, method: "POST", as: { token: challenge }, headers: { cookie } })).status, path).toBe(401);
      const past = await call(handler, { as: { token: challenge }, body, headers: { cookie } }).then((result) => result.status, (error) => error.name);
      expect([401, "NotSignedInError"], path).toContain(past);
    }
    expect(await db.query("select 1 from api_keys")).toEqual([]);
    expect(await memberAccess(db, OTHER_USER, ACCOUNT)).toBeNull();
    // The same invitation works for the finished sign-in, so it was the half one that was refused.
    expect((await call(acceptInvite, { as: "other", body: { token } })).status).toBe(200);
  });
});

describe("retention from the screen", () => {
  it("asks who you are, removes only the count that was shown, and says when it changed", async () => {
    await old();
    await stale();
    expect((await call(retention.PUT, { method: "PUT", body: { kind: "decisions", enabled: true, days: 90 } })).json).toMatchObject({ confirm: "sign_in" });
    await db.query("update sessions set created_at = now()");
    const shown = (await call(preview.POST, { body: { kind: "decisions", days: 90 } })).json.preview;
    expect(shown.count).toBe(1);
    await old();
    const refused = await call(runNow.POST, { body: { kind: "decisions", days: 90, count: 1, cutoff: shown.cutoff } });
    expect([refused.status, refused.json.preview.count]).toEqual([409, 2]);
    const started = await call(runNow.POST, { body: { kind: "decisions", days: 90, count: 2, cutoff: refused.json.preview.cutoff } });
    expect(started.status).toBe(200);
    expect(await db.query("select 1 from decisions where subject = $1", [REMOVED_TEXT])).toEqual([]); // the worker's work, not the web's
    expect((await call(retention.PUT, { method: "PUT", body: { kind: "sandbox_messages", enabled: true, days: 90 } })).status).toBe(400);
    expect((await call(retention.PUT, { method: "PUT", body: { kind: "decisions", enabled: true, days: 7 } })).status).toBe(400);
  });
});

describe("export and sample data", () => {
  it("gives the person's own file after a confirmation, and notes that it was made", async () => {
    await stale();
    expect((await call(exporting.POST, { method: "POST" })).status).toBe(403);
    await db.query("update sessions set created_at = now()");
    const file = await call(exporting.POST, { method: "POST" });
    expect(file.headers.get("content-disposition")).toMatch(/attachment/);
    expect(file.text).toContain(OWNER);
    expect(file.text).not.toContain("them@elsewhere.test");
    expect(await db.query("select user_id from personal_exports")).toEqual([{ user_id: USER }]);
  });

  it("fills only a test mailbox", async () => {
    expect((await call(sample.POST, { method: "POST" })).status).toBe(200);
    await db.query("update mail_accounts set provider = 'composio' where id = $1", [ACCOUNT]);
    expect((await call(sample.POST, { method: "POST" })).status).toBe(403);
  });
});

describe("closing the account", () => {
  it("needs the address typed and a recent sign-in, signs out everywhere, and a new sign-in cancels it and says so", async () => {
    expect((await call(closure.POST, { body: { confirm: "someone@else.test" } })).status).toBe(400);
    await stale();
    expect((await call(closure.POST, { body: { confirm: OWNER } })).json).toMatchObject({ confirm: "sign_in" });
    await db.query("update sessions set created_at = now()");
    const asked = await call(closure.POST, { body: { confirm: OWNER.toUpperCase() } });
    expect(asked.json).toMatchObject({ ok: true, next: "/security/closing" });
    expect(await getClosure(db, USER)).toMatchObject({ status: "waiting" });
    expect((await callProxy({ path: "/rules" })).passed).toBe(false);

    const back = await call(devSignIn, { as: "nobody", body: { email: OWNER, next: "/rules" } });
    expect(back.json.next).toBe("/security/account/close");
    expect(await getClosure(db, USER)).toBeNull();
    expect((await listAccountEvents(db, USER)).kinds).toEqual(expect.arrayContaining(["closure_requested", "closure_cancelled"]));
  });

  it("once the deletion has begun nobody gets in and nothing is cancelled", async () => {
    await call(closure.POST, { body: { confirm: OWNER } });
    await db.query("update account_closures set status = 'deleting'");
    const back = await call(devSignIn, { as: "nobody", body: { email: OWNER } });
    expect(back.json.next).toBe("/security/closing?state=started");
    expect(await db.query("select 1 from sessions where user_id = $1", [USER])).toEqual([]);
    expect(await getClosure(db, USER)).toMatchObject({ status: "deleting" });
  });

  it("is refused to the owner of a shared mailbox, saying how many people use it; a member just leaves", async () => {
    await joinAs("member");
    const refused = await call(closure.POST, { body: { confirm: OWNER } });
    expect([refused.status, refused.json.error]).toEqual([409, `You own ${OWNER}, which one other person uses. Hand it over or remove it first.`]);
    expect(await getClosure(db, USER)).toBeNull();
    expect((await call(closure.POST, { as: "other", body: { confirm: "them@elsewhere.test" } })).status).toBe(200);
    expect((await db.query("select id, status from mail_accounts order by id"))).toEqual([{ id: OTHER, status: "closing" }, { id: ACCOUNT, status: "active" }]);
  });
});

describe("sign-in history", () => {
  it("knows a browser it has seen, and points out a new one after the first", async () => {
    const enter = (cookie = "") => call(devSignIn, { as: "nobody", body: { email: OWNER }, headers: { "user-agent": "Mozilla/5.0 Firefox/130.0", ...(cookie ? { cookie } : {}) } });
    const first = await enter();
    const line = first.headers.getSetCookie().find((entry) => entry.startsWith(`${deviceCookieName()}=`))!;
    expect(line.toLowerCase()).toMatch(/httponly/);
    await enter(line.split(";")[0]);
    expect(await openDeviceNotices(db, USER)).toEqual([]);
    await enter();
    expect(await openDeviceNotices(db, USER)).toHaveLength(1);
    const { rows, total } = await listSignIns(db, USER);
    expect([total, rows[0]!.newDevice, rows[0]!.live]).toEqual([3, true, true]);
    expect((await listSignIns(db, OTHER_USER)).total).toBe(0);
  });
});

describe("what could be misused by somebody who finds a computer unlocked", () => {
  it("needs a recent sign-in: a new key, replacing one, the file with everything, deleting data and removing a mailbox", async () => {
    const made = await call(apiKeys.POST, { body: { name: "Mine", scopes: ["read"] } });
    expect(made.status).toBe(200);
    // The file names the key, but holds no fingerprint of it.
    const [row] = await db.query("select key_hash from api_keys");
    const file = await call(accountExport.GET);
    expect(file.json.tables.api_keys[0]).toMatchObject({ name: "Mine", key_hash: "[not exported]" });
    expect(file.text).not.toContain(row!.key_hash);
    await stale();
    const asks = [
      call(apiKeys.POST, { body: { name: "Another", scopes: ["read"] } }), call(rotateKey.POST, { method: "POST", params: { id: made.json.key.id } }), call(accountExport.GET),
      call(accountDelete.POST, { body: { confirm: "delete my data" } }), call(oneAccount.DELETE, { method: "DELETE", params: { id: ACCOUNT }, body: { confirm: OWNER } }),
    ];
    for (const answer of await Promise.all(asks)) expect([answer.status, answer.json.confirm]).toEqual([403, "sign_in"]);
    expect(await db.query("select key_hash from api_keys")).toEqual([row]);
    expect(await db.query("select 1 from mail_accounts where id = $1", [ACCOUNT])).toHaveLength(1);
  });
});
