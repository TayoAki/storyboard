import { bundleHeading, notifyText, type NotifyItem } from "./notify-format";
import type { Checked } from "./notify-targets";

/** What a browser hands over so it can be sent notifications: an address at its maker's server, and two keys to encrypt with. */
export type PushSubscriptionInfo = { endpoint: string; p256dh: string; auth: string };

/** The push services of Chrome and Edge on Android, Firefox, Safari, and Edge on Windows. Nothing else is ever written to. */
const HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)?push\.apple\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];
export function isPushUrl(value: string): boolean {
  if (value.length > 1000 || !value.startsWith("https://") || /[\s\\@]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.host === url.hostname && url.href === value && HOSTS.some((host) => host.test(url.hostname));
  } catch {
    return false;
  }
}

export function parsePushSubscription(input: unknown): Checked<PushSubscriptionInfo> {
  const { endpoint, keys } = (input ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof endpoint !== "string" || !isPushUrl(endpoint)) return { ok: false, error: "This browser’s notifications are not supported. Chrome, Edge, Firefox and Safari work." };
  // An uncompressed point on the curve is 65 bytes and starts with 4; the other key is 16 bytes.
  if (typeof keys?.p256dh !== "string" || !/^B[A-Za-z0-9_-]{86}$/.test(keys.p256dh) || typeof keys.auth !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(keys.auth)) return { ok: false, error: "The browser gave incomplete keys. Turn notifications off and on again." };
  return { ok: true, value: { endpoint, p256dh: keys.p256dh, auth: keys.auth } };
}

/** What a phone shows. The sender, the subject and the reason, never the text of an email. */
export type PushMessage = { title: string; body: string; path: string; tag: string };
export function pushMessage(items: NotifyItem[], path: string, tag: string): PushMessage {
  const line = (item: NotifyItem) => [item.from, item.subject].map((text) => notifyText(text ?? "", 120)).filter(Boolean).join(": ");
  const only = items.length === 1 ? items[0]! : null;
  const body = only ? [line(only), notifyText(only.why ?? "", 200)] : [...items.slice(0, 4).map(line), items.length > 4 ? `And ${items.length - 4} more` : ""];
  return { title: only ? notifyText(only.title, 100) : bundleHeading(items.length), body: body.filter(Boolean).join("\n"), path, tag };
}
