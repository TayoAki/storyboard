import { randomBytes } from "node:crypto";
import { canEncrypt } from "@app/db";
import { createPkce, signState, STATE_TTL_MS, verifyState } from "@/lib/auth/google";
import { appOriginFromEnv } from "@/lib/auth/policy";

/**
 * Sending someone to Google or Microsoft to allow reading their calendars,
 * and checking who comes back. Only addresses are built here; the worker is
 * the one that talks to the services.
 *
 * STATUS: written from the published docs, NOT run against either service.
 */
type Env = Record<string, string | undefined>;
export type OutsideService = "google" | "microsoft";
export const CALENDAR_COOKIE = "inbox_calendar_connect";
export const CALENDAR_CALLBACK = "/api/calendar/connect/callback";

const SERVICES = {
  google: { authorize: "https://accounts.google.com/o/oauth2/v2/auth", scope: "https://www.googleapis.com/auth/calendar.readonly", clientId: "CALENDAR_GOOGLE_CLIENT_ID", secret: "CALENDAR_GOOGLE_CLIENT_SECRET", extra: { access_type: "offline", prompt: "consent" } },
  microsoft: { authorize: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize", scope: "offline_access Calendars.Read", clientId: "CALENDAR_MICROSOFT_CLIENT_ID", secret: "CALENDAR_MICROSOFT_CLIENT_SECRET", extra: { prompt: "select_account" } },
} as const;
export const isOutsideService = (value: unknown): value is OutsideService => value === "google" || value === "microsoft";

/** Everything a connection needs, or null: until then the app does not offer it. */
export function connectConfig(service: OutsideService, env: Env = process.env): { clientId: string; stateSecret: string; redirectUri: string } | null {
  const { clientId: idName, secret } = SERVICES[service];
  const origin = appOriginFromEnv(env);
  if (!env[idName] || !env[secret] || !env.AUTH_SECRET || env.AUTH_SECRET.length < 32 || !origin || !canEncrypt(env)) return null;
  return { clientId: env[idName]!, stateSecret: env.AUTH_SECRET, redirectUri: `${origin}${CALENDAR_CALLBACK}` };
}
export const offeredServices = (env: Env = process.env): OutsideService[] => (["google", "microsoft"] as const).filter((service) => connectConfig(service, env) !== null);

// `next` in the signed state says which service and mailbox this is for.
const purpose = (service: OutsideService, accountId: string) => `/calendar/connections?service=${service}&account=${encodeURIComponent(accountId)}`;

export function beginConnect(service: OutsideService, accountId: string, env: Env = process.env, now = Date.now()): { url: string; cookie: string; expires: Date } | null {
  const config = connectConfig(service, env);
  if (!config) return null;
  const nonce = randomBytes(16).toString("base64url");
  const pkce = createPkce();
  const state = signState({ nonce, next: purpose(service, accountId), exp: now + STATE_TTL_MS }, config.stateSecret);
  const url = new URL(SERVICES[service].authorize);
  url.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.redirectUri, response_type: "code", scope: SERVICES[service].scope, state, code_challenge: pkce.challenge, code_challenge_method: "S256", ...SERVICES[service].extra,
  }).toString();
  return { url: url.toString(), cookie: `${nonce}.${pkce.verifier}`, expires: new Date(now + STATE_TTL_MS) };
}

/** Who came back: only an unexpired state signed here, from the same browser, for the mailbox now open. */
export function checkReturn(input: { state: string | null; cookie: string | null; accountId: string }, env: Env = process.env, now = Date.now()): { service: OutsideService; verifier: string; redirectUri: string } | null {
  const state = verifyState(input.state, env.AUTH_SECRET ?? "", now);
  const [nonce, verifier, extra] = (input.cookie ?? "").split(".");
  if (!state || !nonce || !verifier || extra !== undefined || nonce !== state.nonce) return null;
  const service = (["google", "microsoft"] as const).find((one) => state.next === purpose(one, input.accountId));
  const config = service && connectConfig(service, env);
  return service && config ? { service, verifier, redirectUri: config.redirectUri } : null;
}
