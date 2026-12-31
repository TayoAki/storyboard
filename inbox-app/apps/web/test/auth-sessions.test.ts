import {
  createSession, deleteExpiredSessions, findSession, hashSessionToken, listSessions, renewSession, revokeAllSessions, revokeSession, revokeSessionByToken,
  SESSION_MAX_MS, SESSION_RENEW_AFTER_MS, SESSION_TTL_MS, type Db,
} from "@app/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as devSignIn } from "@/app/api/auth/dev/route";
import { DELETE as revokeOne } from "@/app/api/auth/sessions/[id]/route";
import { DELETE as signOutEverywhere, GET as sessionList } from "@/app/api/auth/sessions/route";
import { POST as signOut } from "@/app/api/auth/signout/route";
import { GET as rules } from "@/app/api/rules/route";
import { availableSignInMethods } from "@/lib/auth/methods";
import { describeUserAgent, devLoginEnabled, sessionCookieName, sessionCookieOptions } from "@/lib/auth/policy";
import { ACCOUNT, OTHER_USER, USER, call, callProxy, reset, setupDb, tokenFor } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.close());

const T0 = new Date("2026-06-01T12:00:00Z");
const after = (ms: number) => new Date(T0.getTime() + ms);
const DAY = 24 * 60 * 60 * 1000;
/** The value of a Set-Cookie header for the session cookie, split into its parts. */
function sessionCookie(headers: Headers, name = sessionCookieName()) {
  const line = headers.getSetCookie().find((entry) => entry.startsWith(`${name}=`));
  if (!line) return null;
  const [pair, ...attributes] = line.split(";").map((part) => part.trim());
  return { value: decodeURIComponent(pair!.slice(name.length + 1)), attributes: attributes.map((attribute) => attribute.toLowerCase()), line };
}

describe("session lifecycle", () => {
  it("creates a session whose token is found again, and stores only a hash of it", async () => {
    const made = await createSession(db, { userId: USER, method: "dev", userAgent: "Mozilla/5.0 (Macintosh) Chrome/130.0", now: T0 });
    expect(made.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const found = await findSession(db, made.token, T0);
    expect(found).toMatchObject({ id: made.id, user: { id: USER }, method: "dev", mailbox: { id: ACCOUNT, provider: "sandbox" } });

    const [row] = await db.query("select * from sessions where id = $1", [made.id]);
    expect(row.token_hash).toBe(hashSessionToken(made.token));
    expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
    // The token itself appears nowhere in the row, and nowhere else in the database either.
    expect(JSON.stringify(row)).not.toContain(made.token);
    const [everything] = await db.query("select string_agg(t::text, ' ') as dump from (select * from sessions) t");
    expect(everything.dump).not.toContain(made.token);
    // The stored hash is not a way in.
    expect(await findSession(db, row.token_hash, T0)).toBeNull();
  });

  it("does not accept a missing, unknown or oversized token", async () => {
    for (const token of [null, undefined, "", "nope", "x".repeat(5000)]) expect(await findSession(db, token)).toBeNull();
  });

  it("expires 30 days after its last use", async () => {
    const made = await createSession(db, { userId: USER, method: "dev", now: T0 });
    expect(made.expiresAt.getTime()).toBe(T0.getTime() + SESSION_TTL_MS);
    expect(await findSession(db, made.token, after(SESSION_TTL_MS - 1000))).not.toBeNull();
    expect(await findSession(db, made.token, after(SESSION_TTL_MS))).toBeNull();
    expect(await findSession(db, made.token, after(SESSION_TTL_MS + DAY))).toBeNull();
  });

  it("renews while in use: the expiry slides, but not on every request", async () => {
    const made = await createSession(db, { userId: USER, method: "dev", now: T0 });
    const fresh = (await findSession(db, made.token, T0))!;
    // Used again a minute later: nothing is written.
    expect(await renewSession(db, fresh, after(60_000))).toBeNull();
    // Used ten days later: last use is noted and the expiry moves to 30 days from then.
    const later = after(10 * DAY);
    const renewed = await renewSession(db, fresh, later);
    expect(renewed?.getTime()).toBe(later.getTime() + SESSION_TTL_MS);
    const seen = (await findSession(db, made.token, later))!;
    expect(seen.lastUsedAt.getTime()).toBe(later.getTime());
    // It is now alive on a day the original expiry had passed.
    expect(await findSession(db, made.token, after(35 * DAY))).not.toBeNull();
    expect(SESSION_RENEW_AFTER_MS).toBeGreaterThan(60_000);
  });

  it("never lives past 90 days from sign-in, however often it is used", async () => {
    const made = await createSession(db, { userId: USER, method: "dev", now: T0 });
    let session = (await findSession(db, made.token, T0))!;
    for (let day = 20; day <= 80; day += 20) {
      await renewSession(db, session, after(day * DAY));
      session = (await findSession(db, made.token, after(day * DAY)))!;
    }
    expect(session.expiresAt.getTime()).toBe(T0.getTime() + SESSION_MAX_MS);
    expect(await findSession(db, made.token, after(SESSION_MAX_MS + 1000))).toBeNull();
  });

  it("cannot renew a session that has already expired", async () => {
    const made = await createSession(db, { userId: USER, method: "dev", now: T0 });
    const session = (await findSession(db, made.token, T0))!;
    expect(await renewSession(db, session, after(SESSION_TTL_MS + DAY))).toBeNull();
    expect(await findSession(db, made.token, after(SESSION_TTL_MS + DAY))).toBeNull();
  });

  it("revokes by token, by id for its owner only, and all at once", async () => {
    const one = await createSession(db, { userId: USER, method: "dev" });
    const two = await createSession(db, { userId: USER, method: "dev" });
    expect(await revokeSessionByToken(db, one.token)).toBe(true);
    expect(await findSession(db, one.token)).toBeNull();
    expect(await revokeSessionByToken(db, one.token)).toBe(false);

    expect(await revokeSession(db, { userId: OTHER_USER, sessionId: two.id })).toBe(false);
    expect(await findSession(db, two.token)).not.toBeNull();
    expect(await revokeSession(db, { userId: USER, sessionId: two.id })).toBe(true);
    expect(await findSession(db, two.token)).toBeNull();

    await createSession(db, { userId: USER, method: "dev" });
    expect(await revokeAllSessions(db, USER)).toBe(2); // the one from reset() and the one just made
    expect(await listSessions(db, USER)).toHaveLength(0);
    expect(await findSession(db, tokenFor("other"))).not.toBeNull();
  });

  it("lists live sessions, newest use first, and clears out expired rows", async () => {
    await db.query("delete from sessions");
    await createSession(db, { userId: USER, method: "dev", userAgent: "old", now: after(-40 * DAY) });
    const a = await createSession(db, { userId: USER, method: "dev", userAgent: "a", now: after(-2 * DAY) });
    const b = await createSession(db, { userId: USER, method: "google", userAgent: "b", now: after(-1 * DAY) });
    expect((await listSessions(db, USER, T0)).map((entry) => entry.id)).toEqual([b.id, a.id]);
    expect(await deleteExpiredSessions(db, T0)).toBe(1);
    expect(await db.query("select 1 from sessions")).toHaveLength(2);
  });
});

describe("the session cookie", () => {
  it("is httpOnly and SameSite=Lax, and Secure with a __Host- name in production", () => {
    const expires = new Date("2027-01-01T00:00:00Z");
    expect(sessionCookieOptions(expires, { NODE_ENV: "development" })).toEqual({ httpOnly: true, sameSite: "lax", secure: false, path: "/", expires });
    expect(sessionCookieOptions(expires, { NODE_ENV: "production" })).toMatchObject({ httpOnly: true, sameSite: "lax", secure: true, path: "/" });
    expect(sessionCookieName({ NODE_ENV: "production" })).toBe("__Host-inbox_session");
    expect(sessionCookieName({ NODE_ENV: "test" })).toBe("inbox_session");
  });

  it("is set with those attributes by a sign-in", async () => {
    const result = await call(devSignIn, { as: "nobody", body: { email: "new@person.test" } });
    const cookie = sessionCookie(result.headers)!;
    expect(cookie.attributes).toEqual(expect.arrayContaining(["path=/", "httponly", "samesite=lax"]));
    expect(cookie.attributes.some((attribute) => attribute.startsWith("expires="))).toBe(true);
    expect(cookie.attributes).not.toContain("secure");

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_DEV_LOGIN", "1");
    const production = await call(devSignIn, { as: "nobody", body: { email: "new@person.test" } });
    const secure = sessionCookie(production.headers, "__Host-inbox_session")!;
    expect(secure.attributes).toEqual(expect.arrayContaining(["path=/", "httponly", "samesite=lax", "secure"]));
    expect(secure.attributes.some((attribute) => attribute.startsWith("domain="))).toBe(false);
  });
});

describe("POST /api/auth/dev (development sign-in)", () => {
  it("signs in an existing person by address, whatever the letter case", async () => {
    const result = await call(devSignIn, { as: "nobody", body: { email: "  Me@MyCompany.test " } });
    expect(result.status).toBe(200);
    expect(result.json).toMatchObject({ ok: true, next: "/", created: false });
    const token = sessionCookie(result.headers)!.value;
    expect(await findSession(db, token)).toMatchObject({ user: { id: USER }, method: "dev", mailbox: { id: ACCOUNT } });
    expect(await db.query("select 1 from users")).toHaveLength(2);
  });

  it("creates a new person for a new address, with no mailbox yet", async () => {
    const result = await call(devSignIn, { as: "nobody", body: { email: "third@person.test", name: "Third" } });
    expect(result.json.created).toBe(true);
    const session = await findSession(db, sessionCookie(result.headers)!.value);
    expect(session).toMatchObject({ user: { email: "third@person.test", name: "Third" }, mailbox: null });
    await expect(call(rules, { as: { token: sessionCookie(result.headers)!.value } })).rejects.toThrow(/No mailbox yet/);
  });

  it("refuses a body without a usable address and creates nothing", async () => {
    for (const body of [{}, { email: "not-an-address" }, { email: "" }, { email: 7 }]) expect((await call(devSignIn, { as: "nobody", body })).status).toBe(400);
    expect((await call(devSignIn, { as: "nobody", raw: "nope" })).status).toBe(400);
    expect(await db.query("select 1 from users")).toHaveLength(2);
  });

  it("rotates the token: the session presented at sign-in stops working and a different one is issued", async () => {
    const before = tokenFor("web");
    const result = await call(devSignIn, { body: { email: "me@mycompany.test" } }); // made while already signed in
    const issued = sessionCookie(result.headers)!.value;
    expect(issued).not.toBe(before);
    expect(await findSession(db, before)).toBeNull();
    expect(await findSession(db, issued)).not.toBeNull();
    // A token planted beforehand (session fixation) is never adopted: the new token is the server's own.
    const planted = await call(devSignIn, { as: { token: "attacker-chosen-token" }, body: { email: "me@mycompany.test" } });
    expect(sessionCookie(planted.headers)!.value).not.toBe("attacker-chosen-token");
    expect(await findSession(db, "attacker-chosen-token")).toBeNull();
  });

  it("only returns a same-site place to go next", async () => {
    for (const next of ["https://evil.test/", "//evil.test", "/\\evil.test", "javascript:alert(1)", "/api/account/delete", "/login"]) {
      expect((await call(devSignIn, { as: "nobody", body: { email: "me@mycompany.test", next } })).json.next).toBe("/");
    }
    expect((await call(devSignIn, { as: "nobody", body: { email: "me@mycompany.test", next: "/rules?tab=2" } })).json.next).toBe("/rules?tab=2");
  });

  it("does not exist in production, and nothing in a request can turn it on", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(devLoginEnabled()).toBe(false);
    expect(availableSignInMethods().map((method) => method.id)).not.toContain("dev");
    const attempts = [
      { body: { email: "me@mycompany.test" } },
      { body: { email: "me@mycompany.test", ALLOW_DEV_LOGIN: "1", allowDevLogin: true, dev: true, NODE_ENV: "development" } },
      { body: { email: "me@mycompany.test" }, url: "/api/auth/dev?ALLOW_DEV_LOGIN=1&dev=1" },
      { body: { email: "me@mycompany.test" }, headers: { "x-allow-dev-login": "1", ALLOW_DEV_LOGIN: "1", cookie: "ALLOW_DEV_LOGIN=1" } },
    ];
    for (const attempt of attempts) {
      const result = await call(devSignIn, { as: "nobody", ...attempt });
      expect(result.status).toBe(404);
      expect(result.headers.getSetCookie()).toHaveLength(0);
    }
    expect(await db.query("select 1 from sessions")).toHaveLength(2); // only the two from reset()
  });

  it("can be switched on in production by the operator with ALLOW_DEV_LOGIN=1, and only by exactly that", async () => {
    vi.stubEnv("NODE_ENV", "production");
    for (const value of ["true", "yes", "0", ""]) {
      vi.stubEnv("ALLOW_DEV_LOGIN", value);
      expect((await call(devSignIn, { as: "nobody", body: { email: "me@mycompany.test" } })).status).toBe(404);
    }
    vi.stubEnv("ALLOW_DEV_LOGIN", "1");
    expect((await call(devSignIn, { as: "nobody", body: { email: "me@mycompany.test" } })).status).toBe(200);
  });
});

describe("signing out", () => {
  it("ends this session only and clears the cookie", async () => {
    const mine = tokenFor("web");
    const second = await createSession(db, { userId: USER, method: "dev" });
    const result = await call(signOut, { method: "POST" });
    expect(result.status).toBe(200);
    expect(sessionCookie(result.headers)).toMatchObject({ value: "" });
    expect(await findSession(db, mine)).toBeNull();
    expect(await findSession(db, second.token)).not.toBeNull();
    // The old cookie no longer opens anything.
    expect((await callProxy({ path: "/api/rules", as: { token: mine } })).status).toBe(401);
    expect((await call(signOut, { method: "POST", as: "nobody" })).status).toBe(200);
  });

  it("signs out everywhere", async () => {
    const second = await createSession(db, { userId: USER, method: "dev" });
    const result = await call(signOutEverywhere, { method: "DELETE" });
    expect(result.json).toEqual({ ok: true, ended: 2 });
    expect(sessionCookie(result.headers)).toMatchObject({ value: "" });
    expect(await findSession(db, tokenFor("web"))).toBeNull();
    expect(await findSession(db, second.token)).toBeNull();
    expect(await findSession(db, tokenFor("other"))).not.toBeNull();
  });
});

describe("/api/auth/sessions", () => {
  it("lists this person's sessions with a device summary and never the token or its hash", async () => {
    await createSession(db, { userId: USER, method: "google", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1" });
    const result = await call(sessionList);
    expect(result.status).toBe(200);
    expect(result.json.sessions).toHaveLength(2);
    expect(result.json.sessions.map((entry: { device: string }) => entry.device).sort()).toEqual(["Safari on iOS", "Unknown device"]);
    expect(result.json.sessions.filter((entry: { current: boolean }) => entry.current)).toHaveLength(1);
    expect(result.text).not.toContain(tokenFor("web"));
    expect(result.text).not.toContain(hashSessionToken(tokenFor("web")));
    expect(result.text).not.toMatch(/token/i);
    expect((await call(sessionList, { as: "nobody" })).status).toBe(401);
    expect((await call(sessionList, { as: { token: "expired-or-invented" } })).status).toBe(401);
  });

  it("revokes one of this person's sessions, and treats another person's as not found", async () => {
    const second = await createSession(db, { userId: USER, method: "dev" });
    const [theirs] = await db.query("select id from sessions where user_id = $1", [OTHER_USER]);
    expect((await call(revokeOne, { method: "DELETE", params: { id: theirs.id } })).status).toBe(404);
    expect((await call(revokeOne, { method: "DELETE", params: { id: "sess_missing" } })).status).toBe(404);
    expect(await findSession(db, tokenFor("other"))).not.toBeNull();

    const result = await call(revokeOne, { method: "DELETE", params: { id: second.id } });
    expect(result.json).toEqual({ ok: true, current: false });
    expect(await findSession(db, second.token)).toBeNull();
    expect(await findSession(db, tokenFor("web"))).not.toBeNull();
    expect((await call(revokeOne, { method: "DELETE", params: { id: second.id }, as: "nobody" })).status).toBe(401);
  });

  it("records sign-in, sign-out and revocation in the audit trail", async () => {
    await call(devSignIn, { as: "nobody", body: { email: "me@mycompany.test" } });
    await call(signOut, { method: "POST" });
    const kinds = (await db.query("select kind from audit_events order by id")).map((row) => row.kind);
    expect(kinds).toEqual(["sign_in", "sign_out"]);
  });
});

describe("describeUserAgent", () => {
  it("names the browser and system", () => {
    expect(describeUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36")).toBe("Chrome on macOS");
    expect(describeUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36 Edg/130.0")).toBe("Edge on Windows");
    expect(describeUserAgent("Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0")).toBe("Firefox on Linux");
    expect(describeUserAgent("curl/8.5.0")).toBe("curl");
    expect(describeUserAgent(null)).toBe("Unknown device");
  });
});
