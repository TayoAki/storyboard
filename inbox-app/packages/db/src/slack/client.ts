import { createHmac, timingSafeEqual } from "node:crypto";
import { callbackOrigin } from "../notify/channels";
import { canEncrypt } from "../notify/secrets";

/**
 * The Slack app of this installation, and the only code that calls Slack's own
 * interface (https://slack.com/api and nothing else, no redirect followed).
 * Notifications by a pasted address are something else: notify/client.ts.
 */
type Env = Record<string, string | undefined>;
export type SlackApp = { clientId: string; clientSecret: string; signingSecret: string; origin: string };
/** Null while the operator has not set up a Slack app, or this server has no public https address or no key to encrypt with. */
export function slackApp(env: Env = process.env): SlackApp | null {
  const origin = callbackOrigin(env);
  const { SLACK_CLIENT_ID: clientId, SLACK_CLIENT_SECRET: clientSecret, SLACK_SIGNING_SECRET: signingSecret } = env;
  return origin && clientId && clientSecret && signingSecret && canEncrypt(env) ? { clientId, clientSecret, signingSecret, origin } : null;
}
export const SLACK_CALLBACK = "/api/slack-connect/callback";
/** What the bot may do: hear a message sent to it or a mention of it, and answer. It cannot read channels. */
export const SLACK_SCOPES = ["app_mentions:read", "chat:write", "im:history"] as const;
export const slackInstallUrl = (app: SlackApp, state: string) =>
  `https://slack.com/oauth/v2/authorize?${new URLSearchParams({ client_id: app.clientId, scope: SLACK_SCOPES.join(","), redirect_uri: app.origin + SLACK_CALLBACK, state })}`;

/** Slack signs every request over its time and exact bytes. Five minutes, so that an old one cannot be played again. */
export function verifySlackSignature(input: { rawBody: string; timestamp: string | null; signature: string | null; secret: string; now?: Date }): boolean {
  const { rawBody, timestamp, signature, secret, now = new Date() } = input;
  if (!timestamp || !/^\d{1,12}$/.test(timestamp) || !signature || Math.abs(now.getTime() / 1000 - Number(timestamp)) > 300) return false;
  const good = Buffer.from(`v0=${createHmac("sha256", secret).update(`v0:${timestamp}:${rawBody}`).digest("hex")}`);
  const given = Buffer.from(signature);
  return good.length === given.length && timingSafeEqual(good, given);
}

export type SlackFetch = (url: string, init: RequestInit) => Promise<Response>;
let override: SlackFetch | null = null;
/** Tests replace the network with a stub. Pass null to go back to the real one. */
export function setSlackFetch(next: SlackFetch | null): void {
  override = next;
}
export type SlackAnswer = { ok: true; data: any } | { ok: false; error: string };
async function post(method: string, headers: Record<string, string>, body: string): Promise<SlackAnswer> {
  try {
    const response = await (override ?? fetch)(`https://slack.com/api/${method}`, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(15_000) });
    const data = (await response.json()) as { ok?: boolean; error?: string };
    return data?.ok === true ? { ok: true, data } : { ok: false, error: /^[a-z_]{2,60}$/.test(data?.error ?? "") ? data.error! : `status ${response.status}` };
  } catch {
    return { ok: false, error: "unreachable" };
  }
}
export type SlackMethod = "chat.postMessage" | "chat.postEphemeral" | "chat.update" | "auth.revoke";
export const callSlackApi = (token: string, method: SlackMethod, body: Record<string, unknown> = {}) =>
  post(method, { authorization: `Bearer ${token}`, "content-type": "application/json; charset=utf-8" }, JSON.stringify(body));

export type SlackInstall = { teamId: string; teamName: string; botUserId: string; token: string; slackUserId: string };
/** Trade what Slack sent the browser back with for the bot's access. */
export async function finishAtSlack(app: SlackApp, code: string): Promise<{ ok: true; install: SlackInstall } | { ok: false; error: string }> {
  const answer = await post("oauth.v2.access", { "content-type": "application/x-www-form-urlencoded" }, new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, code, redirect_uri: app.origin + SLACK_CALLBACK }).toString());
  if (!answer.ok) return answer;
  const { team, bot_user_id: botUserId, access_token: token, authed_user: person } = answer.data;
  const words = [team?.id, botUserId, token, person?.id];
  if (!words.every((word) => typeof word === "string" && word.length > 0 && word.length < 500)) return { ok: false, error: "incomplete" };
  return { ok: true, install: { teamId: team.id, teamName: String(team.name ?? "Slack").slice(0, 200) || "Slack", botUserId, token, slackUserId: person.id } };
}
