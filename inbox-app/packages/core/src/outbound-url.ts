/**
 * Which addresses a user may give the app to call (a connected tool server, a
 * webhook). Pure: it looks at the text only. What the name points to is
 * checked when the call is made, by the outbound client in @app/db.
 */

export type OutboundUrl = { ok: true; url: string; host: string; port: number } | { ok: false; error: string };

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
/** Names that only mean something inside a network, or are set aside so that they never exist. */
const INSIDE = ["localhost", "local", "internal", "intranet", "lan", "home", "corp", "private", "localdomain", "arpa", "onion", "invalid"];
/** Query names that usually carry a credential, which would then sit in logs on both sides. */
const SECRET_NAME = /^(?:.*[_-])?(?:key|apikey|api_key|token|secret|password|passwd|pwd|auth|sig|signature|code|credential)s?$/i;

const no = (error: string): OutboundUrl => ({ ok: false, error });

/** Ports the operator added to 443, from OUTBOUND_PORTS ("8443, 9443"). Anything that is not a port is ignored. */
export function extraPorts(value: string | undefined): number[] {
  return (value ?? "").split(/[\s,]+/).filter((part) => /^\d{1,5}$/.test(part)).map(Number).filter((port) => port > 0 && port < 65_536);
}

/**
 * Check an address and return it in one normal spelling. The text itself is
 * checked before parsing, because a URL parser quietly repairs tabs,
 * backslashes and odd number formats into something that looks harmless.
 */
export function checkOutboundUrl(input: string, options: { ports?: readonly number[]; ownHost?: string | null } = {}): OutboundUrl {
  const text = input.trim();
  if (!text) return no("Enter an address.");
  if (text.length > 1000) return no("That address is too long.");
  if (!/^https:\/\/[^/]/i.test(text)) return no("The address must start with https://.");
  if (/[^\x21-\x7e]|[\\<>"'`{}|^]/.test(text)) return no("The address has characters that do not belong in one. Write an international name in its xn-- form.");
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return no("That is not a complete address.");
  }
  if (url.protocol !== "https:") return no("The address must start with https://.");
  if (url.username || url.password || /^https:\/\/[^/?#]*@/i.test(text)) return no("Leave user names and passwords out of the address.");
  if (url.hash) return no("Leave out the part after #.");
  for (const name of url.searchParams.keys()) if (SECRET_NAME.test(name)) return no(`“${name}” in the address looks like a credential. Addresses end up in logs, so use the field for a secret instead.`);
  const host = url.hostname;
  const labels = host.split(".");
  if (host.startsWith("[") || /^\d+$/.test(labels.at(-1)!)) return no("Use a name such as tools.example.com, not a number address.");
  if (labels.length < 2 || host.length > 253 || !labels.every((label) => LABEL.test(label))) return no("Use a full public name such as tools.example.com.");
  if (INSIDE.includes(labels.at(-1)!)) return no("That name belongs to a private network. Only public addresses can be used.");
  if (options.ownHost && host === options.ownHost.toLowerCase()) return no("That is this app’s own address.");
  const port = url.port ? Number(url.port) : 443;
  if (port !== 443 && !options.ports?.includes(port)) return no(`Port ${port} is not allowed. Use the normal https port.`);
  return { ok: true, url: url.href, host, port };
}

/** Text from elsewhere, safe to keep and show as text: no control characters, and nothing that is invisible or reorders what is around it. */
export function cleanText(text: unknown, max: number): string {
  if (typeof text !== "string") return "";
  const clean = text.slice(0, max * 2).replace(/\r\n?/g, "\n").replace(INVISIBLE, "");
  const letters = [...clean];
  return letters.length > max ? `${letters.slice(0, max - 1).join("")}…` : clean;
}
const INVISIBLE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0e\ufeff\uffa0\ufff0-\ufffb\u{e0000}-\u{e0fff}]/gu;

/** The same JSON with every character a reader could not see written as an escape, so what is shown is all there is. */
export const visibleJson = (json: string): string => json.replace(INVISIBLE, (found) => [...found].map((char) => [...Array(char.length).keys()].map((i) => `\\u${char.charCodeAt(i).toString(16).padStart(4, "0")}`).join("")).join(""));
