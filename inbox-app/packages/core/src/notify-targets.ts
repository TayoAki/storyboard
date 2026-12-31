/**
 * The only two addresses a notification may be sent to, and what the user must
 * paste to connect each. Everything here fails closed: an address is rebuilt
 * from its checked parts, never passed on as typed.
 */
export const NOTIFY_HOSTS = { slack: "hooks.slack.com", telegram: "api.telegram.org" } as const;
export type NotifyService = keyof typeof NOTIFY_HOSTS;

const SLACK_PATH = /^\/services\/T[A-Z0-9]{2,20}\/B[A-Z0-9]{2,20}\/[A-Za-z0-9]{10,64}$/;
const BOT_TOKEN = /^\d{5,16}:[A-Za-z0-9_-]{30,64}$/;

/** True only for https to exactly the service's host: no user info, no port, no other spelling. */
export function isNotifyUrl(service: NotifyService, value: string): boolean {
  // Checked on the text as well as the parsed URL: a parser quietly turns "\", tabs and capitals into something that looks right.
  if (!value.startsWith(`https://${NOTIFY_HOSTS[service]}/`) || /[\s\\@]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === NOTIFY_HOSTS[service] && url.host === url.hostname && !url.username && !url.password && url.href === value;
  } catch {
    return false;
  }
}

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

/** A Slack incoming-webhook address, exactly as Slack shows it. */
export function parseSlackWebhook(input: string): Checked<string> {
  const value = input.trim();
  if (!isNotifyUrl("slack", value)) return { ok: false, error: "Paste the whole webhook address from Slack. It starts with https://hooks.slack.com/services/." };
  const url = new URL(value);
  if (!SLACK_PATH.test(url.pathname) || url.search || url.hash) return { ok: false, error: "That is not a complete Slack webhook address. It has three parts after /services/." };
  return { ok: true, value: `https://${NOTIFY_HOSTS.slack}${url.pathname}` };
}

/** A Telegram bot token, as BotFather gives it. */
export function parseBotToken(input: string): Checked<string> {
  const value = input.trim();
  return BOT_TOKEN.test(value) ? { ok: true, value } : { ok: false, error: "That is not a bot token. BotFather gives you one that looks like 123456789:AAF…" };
}

/** Where this app is reachable, from APP_URL. Null when unset or unusable. `https` says whether Telegram can call it. */
export function parsePublicUrl(input: string | undefined): { origin: string; https: boolean } | null {
  try {
    const url = new URL((input ?? "").trim());
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    return { origin: `${url.origin}${url.pathname.replace(/\/+$/, "")}`, https: url.protocol === "https:" };
  } catch {
    return null;
  }
}
