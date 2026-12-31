/**
 * Text from outside the app (a guest on the booking page, an .ics file, a
 * connected calendar) before it is stored. It is still only ever shown as
 * text; this takes out what could disguise it: control characters, invisible
 * characters and the ones that reverse the reading direction.
 */
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\ufff9-\ufffb]/g;

export function plainLine(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return cut(value.slice(0, max * 4).normalize("NFC").replace(/[\t\r\n\u2028\u2029]+/g, " ").replace(HIDDEN, "").replace(/\s+/g, " ").trim(), max);
}
export function plainText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return cut(value.slice(0, max * 4).normalize("NFC").replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(HIDDEN, "").replace(/\n{4,}/g, "\n\n\n").trim(), max);
}
/** Never leaves half of a character pair at the end. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const code = text.charCodeAt(max - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max).trimEnd();
}

const ADDRESS = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
/** One bare address, lower-cased, or null. No display name, no list, no comment. */
export function plainAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const address = value.trim().toLowerCase();
  return address.length <= 254 && address.indexOf("@") <= 64 && !address.includes("..") && ADDRESS.test(address) ? address : null;
}
