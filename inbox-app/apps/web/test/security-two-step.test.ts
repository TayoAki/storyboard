import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  beginTwoStepSetup, confirmWithCode, createSession, enableTwoStep, findSession, freshness, getTwoStep, hashSessionToken, hotp, mailAccountForToken, passTwoStepChallenge, totp, totpStep, type Db,
} from "@app/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as devSignIn } from "@/app/api/auth/dev/route";
import { POST as confirm } from "@/app/api/security/confirm/route";
import { POST as renewCodes } from "@/app/api/security/recovery-codes/route";
import { DELETE as turnOff, POST as turnOn } from "@/app/api/security/two-step/route";
import { DELETE as forget, POST as verify } from "@/app/api/security/verify/route";
import { runAs } from "@/lib/auth/context";
import { classifyPath, sessionCookieName } from "@/lib/auth/policy";
import { redirectTo, startSession } from "@/lib/auth/session";
import { challengeCookieName } from "@/lib/security/sign-in";
import { ACCOUNT, OTHER_USER, OWNER, USER, call, callProxy, reset, setupDb, tokenFor } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => {
  await reset(db);
  vi.stubEnv("APP_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.close());

const cookieIn = (headers: Headers, name: string) => {
  const line = headers.getSetCookie().find((entry) => entry.startsWith(`${name}=`));
  return line ? { value: line.slice(name.length + 1).split(";")[0]!, line: line.toLowerCase() } : null;
};
const sessionOf = async (token: string) => (await findSession(db, token))!.id;

/** Turns it on for the signed-in person with a code of the step before, so the current one can still be used. */
async function enable(as: "web" | "other" = "web") {
  const userId = as === "web" ? USER : OTHER_USER;
  const { secret } = await beginTwoStepSetup(db, userId);
  const result = await enableTwoStep(db, { userId, sessionId: await sessionOf(tokenFor(as)), code: hotp(secret, totpStep(new Date()) - 1) });
  if (!result.ok) throw new Error(result.reason);
  return { secret, codes: result.recoveryCodes };
}
const firstStep = async (body: Record<string, unknown> = {}) => {
  const result = await call(devSignIn, { as: "nobody", body: { email: OWNER, ...body } });
  return { result, challenge: cookieIn(result.headers, challengeCookieName())?.value ?? "" };
};
const second = (challenge: string, code: string, extra: Record<string, unknown> = {}) => call(verify, { as: "nobody", body: { code, ...extra }, headers: { cookie: `${challengeCookieName()}=${challenge}` } });
const sessions = async () => (await db.query("select 1 from sessions where user_id = $1", [USER])).length;

describe("signing in with two steps", () => {
  it("gives no session after the first step, and one after a correct code", async () => {
    const { secret } = await enable();
    await db.query("delete from sessions where user_id = $1", [USER]);
    const { result, challenge } = await firstStep({ next: "/rules?tab=2" });
    expect(result.status).toBe(200);
    expect(result.json.next).toBe("/security/verify?next=%2Frules%3Ftab%3D2");
    expect(cookieIn(result.headers, sessionCookieName())?.value ?? "").toBe("");
    expect(await sessions()).toBe(0);
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookieIn(result.headers, challengeCookieName())!.line).toMatch(/httponly/);
    expect(await db.query("select 1 from two_step_challenges where token_hash = $1", [hashSessionToken(challenge)])).toHaveLength(1);

    const done = await second(challenge, totp(secret, new Date()), { next: "/rules?tab=2" });
    expect(done.status).toBe(200);
    expect(done.json.next).toBe("/rules?tab=2");
    const token = cookieIn(done.headers, sessionCookieName())!.value;
    expect(await findSession(db, token)).toMatchObject({ user: { id: USER }, method: "dev" });
    // The challenge is used up, and so is the code.
    expect((await second(challenge, totp(secret, new Date()))).status).toBe(401);
    const again = await firstStep();
    expect((await second(again.challenge, totp(secret, new Date()))).status).toBe(400);
    expect(await sessions()).toBe(1);
  });

  it("holds a redirecting sign-in (Google) the same way, keeping the cookies it had set", async () => {
    await enable();
    const response = redirectTo("/reports");
    response.cookies.set("other", "kept");
    const held = await runAs(null, () => startSession({ headers: new Headers() }, response, { userId: USER, method: "google" }));
    expect(held.sessionId).toBeNull();
    expect(held.response.status).toBe(307);
    expect(held.response.headers.get("location")).toBe("/security/verify?next=%2Freports");
    expect(cookieIn(held.response.headers, "other")!.value).toBe("kept");
    expect(cookieIn(held.response.headers, challengeCookieName())!.value).toHaveLength(43);
  });

  it("the database itself refuses a session made any other way", async () => {
    await enable();
    await expect(createSession(db, { userId: USER, method: "dev" })).rejects.toThrow(/second step has not passed/);
    await expect(createSession(db, { userId: OTHER_USER, method: "dev" })).resolves.toBeTruthy();
  });

  it("a challenge ends after ten minutes, and can be dropped", async () => {
    const { secret } = await enable();
    const one = await firstStep();
    const later = new Date(Date.now() + 10 * 60_000 + 1000);
    expect(await passTwoStepChallenge(db, { token: one.challenge, code: totp(secret, later), now: later })).toEqual({ ok: false, reason: "no_challenge" });
    await call(forget, { method: "DELETE", as: "nobody", headers: { cookie: `${challengeCookieName()}=${one.challenge}` } });
    expect((await second(one.challenge, totp(secret, new Date()))).status).toBe(401);
    expect((await second("", totp(secret, new Date()))).status).toBe(401);
    expect((await second("invented", totp(secret, new Date()))).status).toBe(401);
  });

  it("two requests with the same code: one gets in", async () => {
    const { secret } = await enable();
    const [a, b] = [await firstStep(), await firstStep()];
    const before = await sessions();
    const code = totp(secret, new Date());
    const results = await Promise.all([second(a.challenge, code), second(b.challenge, code)]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 400]);
    expect(await sessions()).toBe(before + 1);
  });

  it("fails closed when the server's key is gone; a recovery code still works", async () => {
    const { secret, codes } = await enable();
    vi.stubEnv("APP_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
    const { challenge } = await firstStep();
    expect((await second(challenge, totp(secret, new Date()))).status).toBe(503);
    vi.stubEnv("APP_ENCRYPTION_KEY", "");
    expect((await second(challenge, totp(secret, new Date()))).status).toBe(503);
    expect((await second(challenge, codes[0]!)).status).toBe(200);
  });
});

describe("a half-signed-in person", () => {
  const APP = join(import.meta.dirname, "../app");
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
  const address = (file: string) => `/${relative(APP, file).split("/").slice(0, -1).filter((part) => !part.startsWith("(")).map((part) => part.replace(/^\[+(\.\.\.)?(.+?)\]+$/, "x")).join("/")}`;
  const files = walk(APP);

  it("is refused by every protected page and API route, whichever cookie carries the token", async () => {
    const { challenge } = { ...(await enable()), ...(await firstStep()) };
    const cookies = [`${challengeCookieName()}=${challenge}`, `${sessionCookieName()}=${challenge}`, `${sessionCookieName()}=${challenge}; ${challengeCookieName()}=${challenge}`];
    const pages = files.filter((file) => file.endsWith("/page.tsx")).map(address).filter((path) => classifyPath(path) === "protected" && path !== "/");
    const routes = files.filter((file) => file.endsWith("/route.ts")).map(address).filter((path) => classifyPath(path) === "protected");
    expect(pages.length).toBeGreaterThan(80);
    expect(routes.length).toBeGreaterThan(80);
    for (const cookie of cookies) {
      for (const path of [...pages, ...routes]) {
        const result = await callProxy({ path, as: "nobody", headers: { cookie } });
        expect(result.passed, path).toBe(false);
        if (path.startsWith("/api/")) expect(result.status, path).toBe(401);
        else expect(result.headers.get("location"), path).toContain("/login");
      }
    }
  }, 120_000);

  it("is refused by the handlers themselves, with the proxy out of the way", async () => {
    await enable();
    const { challenge } = await firstStep();
    expect(await findSession(db, challenge)).toBeNull();
    expect(await mailAccountForToken(db, challenge)).toBeNull();
    let tried = 0;
    for (const file of files.filter((name) => name.endsWith("/route.ts") && classifyPath(address(name)) === "protected")) {
      const module = (await import(file)) as Record<string, any>;
      for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
        if (typeof module[method] !== "function") continue;
        tried++;
        const outcome = await call(module[method], { method, as: { token: challenge }, params: Object.fromEntries([...file.matchAll(/\[(\w+)\]/g)].map((match) => [match[1], "1"])), ...(method === "GET" ? {} : { body: {} }) }).then((result) => (result.headers.get("location")?.includes("/login") ? 401 : result.status), (error) => error.name);
        // 502: a route that reads the mail provider reports "not signed in" the way it reports any failure. 400: the body was refused before anyone was looked up. Nothing answers 2xx, and the only redirect is to the sign-in screen.
        expect([400, 401, 403, 404, 409, 413, 415, 502, 503, "NotSignedInError"], `${method} ${relative(APP, file)}`).toContain(outcome);
      }
    }
    expect(tried).toBeGreaterThan(100);
  }, 120_000);

  it("only session.ts and the second step create sessions", () => {
    const root = join(import.meta.dirname, "..");
    const users = [...walk(join(root, "app")), ...walk(join(root, "lib"))].filter((file) => /\.tsx?$/.test(file) && /\b(createSession|passTwoStepChallenge)\(/.test(readFileSync(file, "utf8"))).map((file) => relative(root, file)).sort();
    expect(users).toEqual(["app/api/security/verify/route.ts", "lib/auth/session.ts"]);
  });
});

describe("limits on wrong codes", () => {
  it("stops after five in a quarter of an hour, per person and not per sign-in, and records it", async () => {
    const { secret } = await enable();
    for (let i = 0; i < 4; i++) expect((await second((await firstStep()).challenge, "000000")).status).toBe(400);
    const { challenge } = await firstStep();
    expect((await second(challenge, "000000")).status).toBe(429);
    // A correct code is refused too while it lasts, from any browser.
    expect((await second(challenge, totp(secret, new Date()))).status).toBe(429);
    expect((await second((await firstStep()).challenge, totp(secret, new Date()))).status).toBe(429);
    expect((await db.query("select kind, count(*)::int as n from sign_ins where user_id = $1 and kind <> 'signed_in' group by kind order by kind", [USER]))).toEqual([{ kind: "code_refused", n: 4 }, { kind: "locked", n: 1 }]);
    // It ends by itself.
    await db.query("update two_step_failures set at = at - interval '16 minutes'");
    expect((await second(challenge, totp(secret, new Date()))).status).toBe(200);
  });

  it("counts wrong codes sent side by side", async () => {
    await enable();
    const challenges = await Promise.all(Array.from({ length: 9 }, () => firstStep()));
    const results = await Promise.all(challenges.map(({ challenge }) => second(challenge, "000000")));
    expect(results.filter((result) => result.status === 400)).toHaveLength(4);
    expect(await db.query("select 1 from two_step_failures where user_id = $1", [USER])).toHaveLength(5);
  });

  it("has a daily limit as well, and leaves recovery codes usable", async () => {
    const { secret, codes } = await enable();
    await db.query("insert into two_step_failures (user_id, kind, at) select $1, 'code', now() - (n || ' hours')::interval from generate_series(1, 20) n", [USER]);
    const { challenge } = await firstStep();
    const locked = await second(challenge, totp(secret, new Date()));
    expect(locked.status).toBe(429);
    expect(new Date(locked.json.retryAt).getTime()).toBeGreaterThan(Date.now() + 3 * 3600_000);
    expect((await second(challenge, codes[3]!)).status).toBe(200);
  });
});

describe("recovery codes", () => {
  it("work once each, however they are typed, and are stored only as hashes", async () => {
    const { codes } = await enable();
    expect(new Set(codes).size).toBe(10);
    const [dump] = await db.query("select string_agg(t::text, ' ') as text from two_step_recovery_codes t");
    for (const code of codes) for (const form of [code, code.replaceAll("-", "")]) expect(dump.text).not.toContain(form);
    const typed = `  ${codes[0]!.toUpperCase().replaceAll("-", " ")} `;
    const done = await second((await firstStep()).challenge, typed);
    expect(done.json).toMatchObject({ ok: true, recoveryLeft: 9 });
    expect((await second((await firstStep()).challenge, codes[0]!)).status).toBe(400);
    expect((await db.query("select second_step from sign_ins where user_id = $1 and kind = 'signed_in'", [USER]))[0].second_step).toBe("recovery");
  });

  it("belong to one person", async () => {
    const mine = await enable();
    await enable("other");
    const { challenge } = { challenge: cookieIn((await call(devSignIn, { as: "nobody", body: { email: "them@elsewhere.test" } })).headers, challengeCookieName())!.value };
    expect((await second(challenge, mine.codes[0]!)).status).toBe(400);
  });

  it("a new set replaces the old one and needs a fresh confirmation", async () => {
    const { secret, codes } = await enable();
    await db.query("update session_confirmations set confirmed_at = now() - interval '11 minutes'");
    expect((await call(renewCodes, { method: "POST" })).json).toMatchObject({ confirm: "code" });
    expect((await call(confirm, { body: { code: totp(secret, new Date()) } })).status).toBe(200);
    const renewed = await call(renewCodes, { method: "POST" });
    expect(renewed.json.recoveryCodes).toHaveLength(10);
    expect((await second((await firstStep({ email: OWNER })).challenge, codes[1]!)).status).toBe(400);
    expect((await second((await firstStep()).challenge, renewed.json.recoveryCodes[1])).status).toBe(200);
  });
});

describe("turning it on and off", () => {
  it("is refused without the server's encryption key", async () => {
    vi.stubEnv("APP_ENCRYPTION_KEY", "");
    expect((await call(turnOn, { body: { code: "123456" } })).status).toBe(503);
    await expect(beginTwoStepSetup(db, USER)).rejects.toThrow(/APP_ENCRYPTION_KEY/);
  });

  it("needs a code from the app, stores the key encrypted, ends the other sessions", async () => {
    const elsewhere = await createSession(db, { userId: USER, method: "dev" });
    expect((await call(turnOn, { body: { code: "123456" } })).status).toBe(409); // no key was shown
    const { secret } = await beginTwoStepSetup(db, USER);
    expect(Buffer.from((await beginTwoStepSetup(db, USER)).secret)).toEqual(Buffer.from(secret)); // a reload shows the same key
    expect((await getTwoStep(db, USER)).enabled).toBe(false);
    expect((await call(turnOn, { body: { code: "000000" } })).status).toBe(400);
    const on = await call(turnOn, { body: { code: totp(secret, new Date()) } });
    expect(on.json).toMatchObject({ ok: true, sessionsEnded: 1 });
    expect(await findSession(db, elsewhere.token)).toBeNull();
    expect(await findSession(db, tokenFor("web"))).not.toBeNull();
    const [row] = await db.query("select secret_enc from user_two_step where user_id = $1", [USER]);
    expect(row.secret_enc).toMatch(/^v1\./);
    expect(await db.query("select 1 from two_step_setups")).toHaveLength(0);
    expect((await call(turnOn, { body: { code: totp(secret, new Date()) } })).status).toBe(409);
  });

  it("a session that signed in long ago cannot turn it on: that would lock the owner out", async () => {
    const { secret } = await beginTwoStepSetup(db, USER);
    await db.query("update sessions set created_at = now() - interval '11 minutes'");
    expect((await call(turnOn, { body: { code: totp(secret, new Date()) } })).json).toMatchObject({ confirm: "sign_in" });
    expect((await getTwoStep(db, USER)).enabled).toBe(false);
  });

  it("turning it off needs a confirmation from the last ten minutes, in this session", async () => {
    const { secret } = await enable();
    await db.query("update session_confirmations set confirmed_at = now() - interval '11 minutes'");
    expect((await call(turnOff, { method: "DELETE" })).status).toBe(403);
    // A confirmation in another session does not count.
    const { challenge } = await firstStep();
    const other = await second(challenge, totp(secret, new Date()));
    expect(other.status).toBe(200);
    expect((await call(turnOff, { method: "DELETE" })).status).toBe(403);
    expect((await call(turnOff, { method: "DELETE", as: { token: cookieIn(other.headers, sessionCookieName())!.value } })).status).toBe(200);
    expect((await getTwoStep(db, USER))).toMatchObject({ enabled: false, recoveryLeft: 0 });
    expect((await call(devSignIn, { as: "nobody", body: { email: OWNER } })).json.next).toBe("/");
  });

  it("a confirmation is kept to its person and session", async () => {
    const { secret } = await enable();
    const mine = await sessionOf(tokenFor("web"));
    expect(await freshness(db, { userId: OTHER_USER, sessionId: mine })).toMatchObject({ fresh: false });
    expect(await confirmWithCode(db, { userId: OTHER_USER, sessionId: await sessionOf(tokenFor("other")), code: totp(secret, new Date()) })).toEqual({ ok: false, reason: "off" });
    expect(ACCOUNT).toBeTruthy();
  });
});
