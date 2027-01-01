import type { Fetch } from "./composio";

/**
 * Where Composio sends its notices of new mail, and the secret it signs them
 * with. Nobody has to copy either: the address is registered when the first
 * mailbox is connected, and the secret is read from Composio with the key
 * this server already has. COMPOSIO_WEBHOOK_SECRET, when set, is used instead.
 *
 * A Composio project has one such address. One that is already there and is
 * not ours is never changed: another copy of this app may be using it.
 */
type Env = Record<string, string | undefined>;
const API = "https://backend.composio.dev/api/v3.1/webhook_subscriptions";
const EVENT = "composio.trigger.message";
const KEEP_MS = 10 * 60_000;
/** Anybody can call the webhook, so "there is none" is remembered too, for a shorter while. */
const KEEP_NONE_MS = 30_000;

/** Our address for notices, or null while the app has no https address of its own. */
function noticeAddress(env: Env): string | null {
  try {
    const url = new URL(env.APP_URL ?? "");
    return url.protocol === "https:" ? `${url.origin}/api/ingest/composio` : null;
  } catch {
    return null;
  }
}

async function subscriptions(key: string, fetcher: Fetch): Promise<any[]> {
  const response = await fetcher(`${API}?limit=50`, { headers: { "x-api-key": key }, signal: AbortSignal.timeout(10_000) });
  const json: any = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Composio did not say where it sends notices (${response.status})`);
  return Array.isArray(json.items) ? json.items : [];
}

let kept: { address: string; secret: string | null; until: number } | null = null;
/** Tests start afresh. */
export const forgetNoticeSecret = () => void (kept = null);

/** The secret notices are signed with, or null when none are on their way here. */
export async function noticeSecret(env: Env = process.env, fetcher: Fetch = fetch, now = Date.now()): Promise<string | null> {
  if (env.COMPOSIO_WEBHOOK_SECRET?.trim()) return env.COMPOSIO_WEBHOOK_SECRET.trim();
  const address = noticeAddress(env);
  if (!env.COMPOSIO_API_KEY || !address) return null;
  if (kept?.address === address && kept.until > now) return kept.secret;
  const found = (await subscriptions(env.COMPOSIO_API_KEY, fetcher).catch(() => [])).find((entry) => entry?.webhook_url === address);
  const secret = typeof found?.secret === "string" && found.secret ? found.secret : null;
  kept = { address, secret, until: now + (secret ? KEEP_MS : KEEP_NONE_MS) };
  return secret;
}

/** Make sure notices come here. Returns what is in the way, or null. */
export async function ensureNotices(env: Env = process.env, fetcher: Fetch = fetch): Promise<string | null> {
  if (env.COMPOSIO_WEBHOOK_SECRET?.trim() || !env.COMPOSIO_API_KEY) return null; // somebody set it up by hand
  const address = noticeAddress(env);
  if (!address) return "APP_URL is not an https address, so Composio has nowhere to send notices of new mail.";
  try {
    const there = await subscriptions(env.COMPOSIO_API_KEY, fetcher);
    if (there.some((entry) => entry?.webhook_url === address)) return null;
    if (there.length > 0) return "Composio already sends this project's notices to another address. Change it in Composio, or use a project of its own for this app.";
    const response = await fetcher(API, {
      method: "POST", headers: { "x-api-key": env.COMPOSIO_API_KEY, "content-type": "application/json" }, signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({ webhook_url: address, enabled_events: [EVENT], version: "V3" }),
    });
    if (!response.ok) return `Composio did not accept the address for notices of new mail (${response.status}).`;
    forgetNoticeSecret();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Composio could not be reached.";
  }
}
