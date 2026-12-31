import { CalendarAccessLost } from "./provider";
import { callJson, type Fetch } from "./http";

/**
 * Keys for Google and Microsoft calendars (OAuth 2.0 with PKCE).
 *
 * STATUS: written from the published docs and NOT run against either service:
 * no client credentials were available. Tests use a stubbed fetch.
 */
export type OutsideService = "google" | "microsoft";
type Env = Record<string, string | undefined>;
export type ServiceKeys = { clientId: string; clientSecret: string };

const TOKEN_URL: Record<OutsideService, string> = {
  google: "https://oauth2.googleapis.com/token",
  microsoft: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
};
export const SERVICE_NAME: Record<OutsideService, string> = { google: "Google Calendar", microsoft: "Microsoft calendar" };

export function serviceKeys(service: OutsideService, env: Env = process.env): ServiceKeys | null {
  const [clientId, clientSecret] = service === "google" ? [env.CALENDAR_GOOGLE_CLIENT_ID, env.CALENDAR_GOOGLE_CLIENT_SECRET] : [env.CALENDAR_MICROSOFT_CLIENT_ID, env.CALENDAR_MICROSOFT_CLIENT_SECRET];
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export type Tokens = { accessToken: string; /** Present on the first exchange, and whenever the service replaces it. */ refreshToken: string | null };

async function askForTokens(service: OutsideService, keys: ServiceKeys, fields: Record<string, string>, fetcher: Fetch): Promise<Tokens> {
  const { status, json } = await callJson(fetcher, TOKEN_URL[service], {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: keys.clientId, client_secret: keys.clientSecret, ...fields }).toString(),
  });
  if (json?.error === "invalid_grant") throw new CalendarAccessLost(SERVICE_NAME[service]);
  if (status !== 200 || typeof json?.access_token !== "string") throw new Error(`${SERVICE_NAME[service]} did not confirm the connection (${status}).`);
  return { accessToken: json.access_token, refreshToken: typeof json.refresh_token === "string" ? json.refresh_token : null };
}

export const exchangeCode = (service: OutsideService, keys: ServiceKeys, input: { code: string; verifier: string; redirectUri: string }, fetcher: Fetch = fetch) =>
  askForTokens(service, keys, { grant_type: "authorization_code", code: input.code, code_verifier: input.verifier, redirect_uri: input.redirectUri }, fetcher);
export const refreshTokens = (service: OutsideService, keys: ServiceKeys, refreshToken: string, fetcher: Fetch = fetch) =>
  askForTokens(service, keys, { grant_type: "refresh_token", refresh_token: refreshToken }, fetcher);
