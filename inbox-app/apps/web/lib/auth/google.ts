import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify as verifySignature, type JsonWebKey } from "node:crypto";
import { appOriginFromEnv, safeNextPath } from "./policy";

/**
 * Google sign-in: the authorization-code flow with PKCE, asking only for
 * identity (openid, email, profile). It never asks for mailbox access; a
 * mailbox is connected separately on the Mailboxes screen.
 *
 * STATUS: written from Google's OpenID Connect documentation and NOT run
 * against Google (no client credentials were available). The tests use a
 * stubbed token endpoint and keys generated locally.
 */

type Env = Record<string, string | undefined>;
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const KEYS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);
/** How long a person has between leaving for Google and coming back. */
export const STATE_TTL_MS = 10 * 60 * 1000;
/** Tolerance for a clock that is slightly off. */
const SKEW_SECONDS = 60;

export const OAUTH_COOKIE = "inbox_oauth";
export const CALLBACK_PATH = "/api/auth/google/callback";

export type GoogleConfig = { clientId: string; clientSecret: string; stateSecret: string; appOrigin: string | null };

/**
 * The settings for Google sign-in, or null when it is not set up. It needs a
 * client id and secret, AUTH_SECRET (32 characters or more) to sign `state`,
 * and in production APP_URL, so the return address never depends on a header.
 */
export function googleConfig(env: Env = process.env): GoogleConfig | null {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, AUTH_SECRET: stateSecret } = env;
  if (!clientId || !clientSecret || !stateSecret || stateSecret.length < 32) return null;
  const appOrigin = appOriginFromEnv(env);
  if (env.NODE_ENV === "production" && !appOrigin) return null;
  return { clientId, clientSecret, stateSecret, appOrigin };
}

export const redirectUri = (config: GoogleConfig, requestOrigin: string) => `${config.appOrigin ?? requestOrigin}${CALLBACK_PATH}`;

const b64url = (data: Buffer | string) => Buffer.from(data).toString("base64url");

/** A PKCE pair: the verifier stays in the browser's cookie, its SHA-256 goes to Google. */
export function createPkce(): { verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash("sha256").update(verifier).digest()) };
}

export type StatePayload = { nonce: string; next: string; exp: number };

/** `state` is `<payload>.<HMAC-SHA256>`: it cannot be altered, and it stops working at `exp`. */
export function signState(payload: StatePayload, secret: string): string {
  const body = b64url(JSON.stringify(payload));
  return `${body}.${b64url(createHmac("sha256", secret).update(body).digest())}`;
}

export function verifyState(state: string | null | undefined, secret: string, now: number = Date.now()): StatePayload | null {
  if (!state || state.length > 4000) return null;
  const [body, signature, extra] = state.split(".");
  if (!body || !signature || extra !== undefined) return null;
  const expected = createHmac("sha256", secret).update(body).digest();
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as StatePayload;
    if (typeof payload.nonce !== "string" || typeof payload.next !== "string" || typeof payload.exp !== "number") return null;
    if (payload.exp <= now) return null;
    return { nonce: payload.nonce, next: safeNextPath(payload.next), exp: payload.exp };
  } catch {
    return null;
  }
}

/** Everything the start of the flow produces: where to send the browser, and what to keep in its cookie. */
export function beginAuthorization(config: GoogleConfig, input: { requestOrigin: string; next: string | null; now?: number }): { url: string; cookie: string; expires: Date } {
  const now = input.now ?? Date.now();
  const nonce = b64url(randomBytes(16));
  const pkce = createPkce();
  const state = signState({ nonce, next: safeNextPath(input.next), exp: now + STATE_TTL_MS }, config.stateSecret);
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: redirectUri(config, input.requestOrigin),
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: pkce.challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return { url: url.toString(), cookie: `${nonce}.${pkce.verifier}`, expires: new Date(now + STATE_TTL_MS) };
}

export type GoogleIdentity = { subject: string; email: string; name: string | null };
/** Why a return from Google was refused. The sign-in screen has plain words for each. */
export type GoogleFailure = "cancelled" | "state" | "exchange" | "token";
export type CallbackResult = { ok: true; identity: GoogleIdentity; next: string } | { ok: false; reason: GoogleFailure; detail: string };

/**
 * Handles the return from Google. Rejects unless: `state` is ours and
 * unexpired, it matches the cookie this browser was given at the start, the
 * code exchanges for an ID token, and that token is signed by Google, issued
 * by Google, for this app, unexpired, for this attempt (nonce), with a
 * verified email address.
 */
export async function completeAuthorization(
  config: GoogleConfig,
  input: { code: string | null; state: string | null; error: string | null; cookie: string | null; requestOrigin: string; now?: number; fetch?: Fetch },
): Promise<CallbackResult> {
  const now = input.now ?? Date.now();
  const fail = (reason: GoogleFailure, detail: string): CallbackResult => ({ ok: false, reason, detail });
  if (input.error) return fail("cancelled", `Google returned "${input.error.slice(0, 80)}"`);
  const state = verifyState(input.state, config.stateSecret, now);
  if (!state) return fail("state", "state is missing, altered or expired");
  const [nonce, verifier, extra] = (input.cookie ?? "").split(".");
  if (!nonce || !verifier || extra !== undefined || nonce !== state.nonce) return fail("state", "state does not belong to this browser");
  if (!input.code) return fail("exchange", "no authorization code");

  const fetcher = input.fetch ?? fetch;
  let idToken: unknown;
  try {
    const response = await fetcher(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code", code: input.code, client_id: config.clientId, client_secret: config.clientSecret,
        redirect_uri: redirectUri(config, input.requestOrigin), code_verifier: verifier,
      }).toString(),
    });
    if (!response.ok) return fail("exchange", `token endpoint answered ${response.status}`);
    idToken = ((await response.json()) as { id_token?: unknown }).id_token;
  } catch (error) {
    return fail("exchange", error instanceof Error ? error.message : "token request failed");
  }
  if (typeof idToken !== "string") return fail("exchange", "no ID token in the answer");

  const verified = await verifyIdToken(idToken, { clientId: config.clientId, nonce, now, fetch: fetcher });
  if (!verified.ok) return fail("token", verified.error);
  return { ok: true, identity: verified.identity, next: state.next };
}

type Jwk = JsonWebKey & { kid?: string; alg?: string; use?: string };
let cachedKeys: { keys: Jwk[]; until: number } | null = null;

async function googleKeys(fetcher: Fetch, now: number, refresh = false): Promise<Jwk[]> {
  if (!refresh && cachedKeys && cachedKeys.until > now) return cachedKeys.keys;
  const response = await fetcher(KEYS_URL);
  if (!response.ok) throw new Error(`key endpoint answered ${response.status}`);
  const keys = ((await response.json()) as { keys?: Jwk[] }).keys ?? [];
  cachedKeys = { keys, until: now + 60 * 60 * 1000 };
  return keys;
}

/** Forget fetched signing keys (tests). */
export const clearKeyCache = () => void (cachedKeys = null);

export type IdTokenResult = { ok: true; identity: GoogleIdentity } | { ok: false; error: string };

/** Verifies an ID token's signature (RS256, against Google's published keys) and its claims. */
export async function verifyIdToken(token: string, input: { clientId: string; nonce: string; now?: number; fetch?: Fetch }): Promise<IdTokenResult> {
  const now = input.now ?? Date.now();
  const bad = (error: string): IdTokenResult => ({ ok: false, error });
  const parts = token.split(".");
  if (parts.length !== 3) return bad("not a signed token");
  let header: { alg?: string; kid?: string };
  let claims: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(parts[0]!, "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8"));
  } catch {
    return bad("unreadable token");
  }
  // Only the algorithm Google signs with. In particular never "none" and never a shared-secret algorithm.
  if (header.alg !== "RS256" || !header.kid) return bad("unexpected signing algorithm");

  const fetcher = input.fetch ?? fetch;
  let key: Jwk | undefined;
  try {
    key = (await googleKeys(fetcher, now)).find((entry) => entry.kid === header.kid);
    // Google rotates keys: an unknown key id is looked up once more before giving up.
    if (!key) key = (await googleKeys(fetcher, now, true)).find((entry) => entry.kid === header.kid);
  } catch (error) {
    return bad(error instanceof Error ? error.message : "signing keys unavailable");
  }
  if (!key || key.kty !== "RSA") return bad("signed with an unknown key");
  let signed = false;
  try {
    signed = verifySignature("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key, format: "jwk" }), Buffer.from(parts[2]!, "base64url"));
  } catch {
    signed = false;
  }
  if (!signed) return bad("signature does not verify");

  const seconds = Math.floor(now / 1000);
  if (typeof claims.iss !== "string" || !ISSUERS.has(claims.iss)) return bad("wrong issuer");
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (audience.length !== 1 || audience[0] !== input.clientId) return bad("issued for a different app");
  if (typeof claims.exp !== "number" || claims.exp + SKEW_SECONDS <= seconds) return bad("expired");
  if (typeof claims.iat === "number" && claims.iat - SKEW_SECONDS > seconds) return bad("issued in the future");
  if (claims.nonce !== input.nonce) return bad("not for this sign-in attempt");
  if (claims.email_verified !== true && claims.email_verified !== "true") return bad("email address not verified");
  if (typeof claims.email !== "string" || !claims.email.includes("@") || typeof claims.sub !== "string" || !claims.sub) return bad("no identity in the token");
  return { ok: true, identity: { subject: claims.sub, email: claims.email, name: typeof claims.name === "string" ? claims.name : null } };
}
