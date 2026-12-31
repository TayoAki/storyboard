import { createHash, createHmac, createSign, generateKeyPairSync, type KeyObject } from "node:crypto";
import { findSession, type Db } from "@app/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as callback } from "@/app/api/auth/google/callback/route";
import { GET as start } from "@/app/api/auth/google/start/route";
import {
  beginAuthorization, clearKeyCache, completeAuthorization, googleConfig, signState, STATE_TTL_MS, verifyIdToken, verifyState, type Fetch, type GoogleConfig,
} from "@/lib/auth/google";
import { availableSignInMethods } from "@/lib/auth/methods";
import { call, reset, setupDb, tokenFor, USER } from "./helpers";

/**
 * Google sign-in, exercised without Google: the token endpoint and the
 * signing-key endpoint are stubbed, and ID tokens are signed with an RSA key
 * generated here. This shows the flow and every rejection; it does not show
 * that Google's real answers have the shape assumed.
 */

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => { await reset(db); clearKeyCache(); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
afterAll(() => db.close());

const NOW = Date.parse("2026-06-01T12:00:00Z");
const CLIENT_ID = "client-123.apps.googleusercontent.com";
const SECRET = "s".repeat(40);
const CONFIG: GoogleConfig = { clientId: CLIENT_ID, clientSecret: "shh", stateSecret: SECRET, appOrigin: "https://app.example" };
const ORIGIN = "http://localhost:3000";

const google = generateKeyPairSync("rsa", { modulusLength: 2048 });
const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });
const JWKS = { keys: [{ ...google.publicKey.export({ format: "jwk" }), kid: "key-1", alg: "RS256", use: "sig" }] };
const b64 = (value: unknown) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

function idToken(claims: Record<string, unknown> = {}, options: { key?: KeyObject; header?: Record<string, unknown> } = {}): string {
  const header = { alg: "RS256", kid: "key-1", typ: "JWT", ...options.header };
  const body = { iss: "https://accounts.google.com", aud: CLIENT_ID, sub: "google-sub-1", email: "Ana@Example.com", email_verified: true, name: "Ana", iat: NOW / 1000 - 5, exp: NOW / 1000 + 3600, nonce: "the-nonce", ...claims };
  const unsigned = `${b64(header)}.${b64(body)}`;
  return `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(options.key ?? google.privateKey).toString("base64url")}`;
}

/** Stands in for Google's two endpoints and records what was sent to the token endpoint. */
function fakeGoogle(token: string | null, options: { tokenStatus?: number } = {}) {
  const sent: { url: string; body: URLSearchParams }[] = [];
  const fetcher: Fetch = async (url, init) => {
    if (url.includes("/certs")) return Response.json(JWKS);
    sent.push({ url, body: new URLSearchParams(String(init?.body)) });
    if (options.tokenStatus) return Response.json({ error: "invalid_grant" }, { status: options.tokenStatus });
    return Response.json(token === null ? { access_token: "x" } : { id_token: token, access_token: "x" });
  };
  return { fetcher, sent };
}

/** A started flow: what the browser keeps (cookie) and what comes back in the address (state). */
function started(next: string | null = "/rules") {
  const begun = beginAuthorization(CONFIG, { requestOrigin: ORIGIN, next, now: NOW });
  const url = new URL(begun.url);
  return { begun, url, state: url.searchParams.get("state")!, nonce: url.searchParams.get("nonce")!, cookie: begun.cookie };
}

describe("configuration", () => {
  it("is off unless the client id, client secret and a long AUTH_SECRET are all set", () => {
    const full = { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret", AUTH_SECRET: SECRET };
    expect(googleConfig(full)).toMatchObject({ clientId: "id", appOrigin: null });
    for (const missing of Object.keys(full)) expect(googleConfig({ ...full, [missing]: "" })).toBeNull();
    expect(googleConfig({ ...full, AUTH_SECRET: "too-short" })).toBeNull();
    // In production the return address must come from APP_URL, never from a request header.
    expect(googleConfig({ ...full, NODE_ENV: "production" })).toBeNull();
    expect(googleConfig({ ...full, NODE_ENV: "production", APP_URL: "https://app.example/whatever" })).toMatchObject({ appOrigin: "https://app.example" });
  });

  it("hides the button when unconfigured, and the start address goes back to the sign-in screen", async () => {
    expect(availableSignInMethods({ NODE_ENV: "production" })).toEqual([]);
    expect(availableSignInMethods({ NODE_ENV: "production", GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s", AUTH_SECRET: SECRET, APP_URL: "https://app.example" }).map((method) => method.id)).toEqual(["google"]);
    const result = await call(start, { as: "nobody", url: "/api/auth/google/start" });
    expect(result.status).toBe(307);
    expect(result.headers.get("location")).toBe("/login?error=google_unavailable");
  });
});

describe("the address the browser is sent to", () => {
  it("asks for identity only, with PKCE, a nonce and a signed state", () => {
    const { url, cookie, state, begun } = started("/rules?tab=2");
    expect(`${url.origin}${url.pathname}`).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    const query = Object.fromEntries(url.searchParams);
    expect(query).toMatchObject({
      client_id: CLIENT_ID, response_type: "code", scope: "openid email profile", code_challenge_method: "S256",
      redirect_uri: "https://app.example/api/auth/google/callback",
    });
    // No mailbox scope, and no offline access: this is sign-in, not a mailbox connection.
    expect(query.scope).not.toMatch(/gmail|mail\.google/);
    expect(query.access_type).toBeUndefined();
    // The challenge is the SHA-256 of the verifier kept in the cookie.
    const [nonce, verifier] = cookie.split(".");
    expect(query.nonce).toBe(nonce);
    expect(query.code_challenge).toBe(createHash("sha256").update(verifier!).digest("base64url"));
    expect(verifier!.length).toBeGreaterThanOrEqual(43);
    expect(url.toString()).not.toContain(verifier!);
    expect(verifyState(state, SECRET, NOW)).toEqual({ nonce, next: "/rules?tab=2", exp: NOW + STATE_TTL_MS });
    expect(begun.expires.getTime()).toBe(NOW + STATE_TTL_MS);
  });

  it("uses the request's own origin only when APP_URL is not set, and never carries an off-site return", () => {
    const begun = beginAuthorization({ ...CONFIG, appOrigin: null }, { requestOrigin: ORIGIN, next: "https://evil.test/", now: NOW });
    const url = new URL(begun.url);
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/auth/google/callback");
    expect(verifyState(url.searchParams.get("state"), SECRET, NOW)?.next).toBe("/");
  });

  it("sets the PKCE cookie httpOnly and only for the callback address (route)", async () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", CLIENT_ID);
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "shh");
    vi.stubEnv("AUTH_SECRET", SECRET);
    const result = await call(start, { as: "nobody", url: "/api/auth/google/start?next=/rules" });
    expect(result.headers.get("location")).toMatch(/^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/);
    const cookie = result.headers.getSetCookie().find((line) => line.startsWith("inbox_oauth="))!.toLowerCase();
    expect(cookie).toContain("httponly");
    expect(cookie).toContain("samesite=lax");
    expect(cookie).toContain("path=/api/auth/google/callback");
  });
});

describe("state", () => {
  it("is refused when altered, signed with another secret, malformed or expired", () => {
    const good = signState({ nonce: "n", next: "/", exp: NOW + 1000 }, SECRET);
    expect(verifyState(good, SECRET, NOW)).toMatchObject({ nonce: "n" });
    const [body, signature] = good.split(".");
    const forgedBody = b64({ nonce: "n", next: "/", exp: NOW + 10 ** 9 });
    expect(verifyState(`${forgedBody}.${signature}`, SECRET, NOW)).toBeNull();
    expect(verifyState(`${body}.${createHmac("sha256", "other").update(body!).digest("base64url")}`, SECRET, NOW)).toBeNull();
    expect(verifyState(signState({ nonce: "n", next: "/", exp: NOW + 1000 }, "another-secret"), SECRET, NOW)).toBeNull();
    for (const junk of [null, "", "abc", `${body}`, `${body}.${signature}.x`, `${body}.`]) expect(verifyState(junk, SECRET, NOW)).toBeNull();
    expect(verifyState(good, SECRET, NOW + 1000)).toBeNull();
    expect(verifyState(good, SECRET, NOW + STATE_TTL_MS)).toBeNull();
  });
});

describe("the return from Google", () => {
  it("accepts a correctly signed answer and exchanges the code with the verifier", async () => {
    const flow = started();
    const { fetcher, sent } = fakeGoogle(idToken({ nonce: flow.nonce }));
    const result = await completeAuthorization(CONFIG, { code: "the-code", state: flow.state, error: null, cookie: flow.cookie, requestOrigin: ORIGIN, now: NOW + 5000, fetch: fetcher });
    expect(result).toEqual({ ok: true, identity: { subject: "google-sub-1", email: "Ana@Example.com", name: "Ana" }, next: "/rules" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("https://oauth2.googleapis.com/token");
    expect(Object.fromEntries(sent[0]!.body)).toEqual({
      grant_type: "authorization_code", code: "the-code", client_id: CLIENT_ID, client_secret: "shh",
      redirect_uri: "https://app.example/api/auth/google/callback", code_verifier: flow.cookie.split(".")[1],
    });
  });

  const complete = (overrides: Partial<Parameters<typeof completeAuthorization>[1]>, token: string | null, options?: { tokenStatus?: number }) => {
    const flow = started();
    const { fetcher, sent } = fakeGoogle(token === null ? null : token.replace("NONCE", flow.nonce), options);
    return completeAuthorization(CONFIG, { code: "the-code", state: flow.state, error: null, cookie: flow.cookie, requestOrigin: ORIGIN, now: NOW + 5000, fetch: fetcher, ...overrides }).then((result) => ({ result, sent, flow }));
  };

  it("rejects when the person cancelled at Google", async () => {
    const { result, sent } = await complete({ error: "access_denied", code: null }, idToken());
    expect(result).toMatchObject({ ok: false, reason: "cancelled" });
    expect(sent).toHaveLength(0);
  });

  it("rejects a missing, altered or expired state before contacting Google", async () => {
    for (const overrides of [{ state: null }, { state: "junk.junk" }, { state: signState({ nonce: "x", next: "/", exp: NOW + 99999 }, "wrong-secret") }, { now: NOW + STATE_TTL_MS + 1 }]) {
      const { result, sent } = await complete(overrides, idToken());
      expect(result).toMatchObject({ ok: false, reason: "state" });
      expect(sent).toHaveLength(0);
    }
  });

  it("rejects a state that was not started in this browser (no cookie, or another attempt's cookie)", async () => {
    const other = started();
    for (const cookie of [null, "", other.cookie, "only-one-part"]) {
      const { result, sent } = await complete({ cookie }, idToken());
      expect(result).toMatchObject({ ok: false, reason: "state" });
      expect(sent).toHaveLength(0);
    }
  });

  it("rejects when there is no code, the exchange fails, or no ID token comes back", async () => {
    expect((await complete({ code: null }, idToken())).result).toMatchObject({ ok: false, reason: "exchange" });
    expect((await complete({}, idToken(), { tokenStatus: 400 })).result).toMatchObject({ ok: false, reason: "exchange" });
    expect((await complete({}, null)).result).toMatchObject({ ok: false, reason: "exchange" });
    const failing: Fetch = async () => { throw new Error("network down"); };
    expect((await complete({ fetch: failing }, idToken())).result).toMatchObject({ ok: false, reason: "exchange", detail: "network down" });
  });

  it("rejects an ID token that fails any single check", async () => {
    const wrong: [string, () => string][] = [
      ["signed by someone else", () => idToken({ nonce: "NONCE" }, { key: stranger.privateKey })],
      ["unsigned (alg none)", () => `${b64({ alg: "none", kid: "key-1" })}.${b64({ iss: "https://accounts.google.com", aud: CLIENT_ID, sub: "s", email: "a@b.test", email_verified: true, exp: NOW / 1000 + 60, nonce: "NONCE" })}.`],
      ["signed with a shared secret (HS256)", () => idToken({ nonce: "NONCE" }, { header: { alg: "HS256" } })],
      ["signed with an unknown key id", () => idToken({ nonce: "NONCE" }, { header: { kid: "key-9" } })],
      ["altered after signing", () => { const [h, , s] = idToken({ nonce: "NONCE" }).split("."); return `${h}.${b64({ iss: "https://accounts.google.com", aud: CLIENT_ID, sub: "someone-else", email: "boss@example.com", email_verified: true, exp: NOW / 1000 + 60, nonce: "NONCE" })}.${s}`; }],
      ["wrong issuer", () => idToken({ nonce: "NONCE", iss: "https://accounts.evil.test" })],
      ["wrong audience", () => idToken({ nonce: "NONCE", aud: "another-app.apps.googleusercontent.com" })],
      ["several audiences", () => idToken({ nonce: "NONCE", aud: [CLIENT_ID, "another-app"] })],
      ["expired", () => idToken({ nonce: "NONCE", exp: NOW / 1000 - 3600 })],
      ["issued in the future", () => idToken({ nonce: "NONCE", iat: NOW / 1000 + 3600 })],
      ["email not verified", () => idToken({ nonce: "NONCE", email_verified: false })],
      ["no email-verified claim", () => idToken({ nonce: "NONCE", email_verified: undefined })],
      ["no email", () => idToken({ nonce: "NONCE", email: undefined })],
      ["another attempt's nonce", () => idToken({ nonce: "someone-elses-nonce" })],
      ["not a token", () => "garbage"],
    ];
    for (const [name, make] of wrong) {
      const { result } = await complete({}, make());
      expect(result, name).toMatchObject({ ok: false, reason: "token" });
    }
  });

  it("looks the signing keys up again once for an unknown key id (rotation), then gives up", async () => {
    let keyRequests = 0;
    const fetcher: Fetch = async (url) => { if (url.includes("/certs")) keyRequests++; return Response.json(JWKS); };
    expect(await verifyIdToken(idToken({ nonce: "n" }), { clientId: CLIENT_ID, nonce: "n", now: NOW, fetch: fetcher })).toMatchObject({ ok: true });
    expect(keyRequests).toBe(1);
    expect(await verifyIdToken(idToken({ nonce: "n" }), { clientId: CLIENT_ID, nonce: "n", now: NOW, fetch: fetcher })).toMatchObject({ ok: true });
    expect(keyRequests).toBe(1); // cached
    expect(await verifyIdToken(idToken({ nonce: "n" }, { header: { kid: "new-key" } }), { clientId: CLIENT_ID, nonce: "n", now: NOW, fetch: fetcher })).toEqual({ ok: false, error: "signed with an unknown key" });
    expect(keyRequests).toBe(2);
  });
});

describe("GET /api/auth/google/callback (route)", () => {
  /** Starts a flow through the real start route and stubs Google for the return. */
  async function flowThroughRoutes(claims: Record<string, unknown> = {}) {
    vi.stubEnv("GOOGLE_CLIENT_ID", CLIENT_ID);
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "shh");
    vi.stubEnv("AUTH_SECRET", SECRET);
    const begun = await call(start, { as: "nobody", url: "/api/auth/google/start?next=/rules" });
    const url = new URL(begun.headers.get("location")!);
    const cookie = begun.headers.getSetCookie().find((line) => line.startsWith("inbox_oauth="))!.split(";")[0]!;
    const now = Date.now() / 1000;
    const { fetcher } = fakeGoogle(idToken({ nonce: url.searchParams.get("nonce"), iat: now - 5, exp: now + 3600, ...claims }));
    vi.stubGlobal("fetch", fetcher);
    return { state: url.searchParams.get("state")!, cookie };
  }
  const sessionCookie = (headers: Headers) => headers.getSetCookie().find((line) => line.startsWith("inbox_session="))?.split(";")[0]?.split("=")[1] ?? null;

  it("creates the person and signs them in, then returns to where they were going", async () => {
    const { state, cookie } = await flowThroughRoutes({ email: "new.person@example.com", sub: "sub-new" });
    const result = await call(callback, { as: "nobody", url: `/api/auth/google/callback?code=abc&state=${encodeURIComponent(state)}`, headers: { cookie } });
    expect(result.status).toBe(307);
    expect(result.headers.get("location")).toBe("/rules");
    const session = await findSession(db, sessionCookie(result.headers));
    expect(session).toMatchObject({ method: "google", user: { email: "new.person@example.com", name: "Ana" }, mailbox: null });
    expect(await db.query("select provider, subject from user_identities")).toEqual([{ provider: "google", subject: "sub-new" }]);
    // The same Google identity signs in as the same person next time, even with a changed address.
    const again = await flowThroughRoutes({ email: "renamed@example.com", sub: "sub-new" });
    const second = await call(callback, { as: "nobody", url: `/api/auth/google/callback?code=abc&state=${encodeURIComponent(again.state)}`, headers: { cookie: again.cookie } });
    expect((await findSession(db, sessionCookie(second.headers)))?.user.id).toBe(session!.user.id);
    expect(await db.query("select 1 from users")).toHaveLength(3);
  });

  it("joins the existing person with the same verified address, and rotates any session presented", async () => {
    const { state, cookie } = await flowThroughRoutes({ email: "ME@mycompany.test", sub: "sub-me" });
    const before = tokenFor("web");
    const result = await call(callback, { url: `/api/auth/google/callback?code=abc&state=${encodeURIComponent(state)}`, headers: { cookie } });
    const issued = sessionCookie(result.headers);
    expect((await findSession(db, issued))?.user.id).toBe(USER);
    expect(issued).not.toBe(before);
    expect(await findSession(db, before)).toBeNull();
  });

  it("does not hand a person's mailboxes to a different Google account that now has their address", async () => {
    const first = await flowThroughRoutes({ email: "me@mycompany.test", sub: "sub-me" });
    await call(callback, { as: "nobody", url: `/api/auth/google/callback?code=abc&state=${encodeURIComponent(first.state)}`, headers: { cookie: first.cookie } });
    const newcomer = await flowThroughRoutes({ email: "me@mycompany.test", sub: "sub-newcomer" });
    const result = await call(callback, { as: "nobody", url: `/api/auth/google/callback?code=abc&state=${encodeURIComponent(newcomer.state)}`, headers: { cookie: newcomer.cookie } });
    expect(result.headers.get("location")).toMatch(/\/login\?error=google_taken$/);
    expect(sessionCookie(result.headers)).toBeNull();
    expect(await db.query("select subject from user_identities")).toEqual([{ subject: "sub-me" }]);
  });

  it("signs nobody in when the answer does not verify, and says why on the sign-in screen", async () => {
    const { state, cookie } = await flowThroughRoutes({ email_verified: false });
    const users = (await db.query("select 1 from users")).length;
    const result = await call(callback, { as: "nobody", url: `/api/auth/google/callback?code=abc&state=${encodeURIComponent(state)}`, headers: { cookie } });
    expect(result.headers.get("location")).toBe("/login?error=google_token");
    expect(sessionCookie(result.headers)).toBeNull();
    expect(await db.query("select 1 from users")).toHaveLength(users);
    const noCookie = await call(callback, { as: "nobody", url: `/api/auth/google/callback?code=abc&state=${encodeURIComponent(state)}` });
    expect(noCookie.headers.get("location")).toBe("/login?error=google_state");
    const cancelled = await call(callback, { as: "nobody", url: "/api/auth/google/callback?error=access_denied", headers: { cookie } });
    expect(cancelled.headers.get("location")).toBe("/login?error=google_cancelled");
    expect((await db.query("select kind from audit_events")).map((row) => row.kind)).toEqual(["sign_in_refused", "sign_in_refused", "sign_in_refused"]);
  });
});
