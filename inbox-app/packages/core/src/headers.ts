import { calendarMark } from "./calendar";
import { isValidEmail } from "./lead";
import { withoutMarks } from "./rich-text";
import type { Message, MessageHeaders } from "./types";

/**
 * Parse a raw `List-Unsubscribe` value ("<https://…>, <mailto:…>") into its
 * first https link and first mailto entry. Anything else (http links, bare
 * text, malformed entries) is ignored. Pure string work: nothing is requested.
 *
 * The https link is returned exactly as sent and is NOT yet known to be safe
 * to show; pass it through `unsubscribeHost` (see `headerUnsubscribeLink`).
 */
export function parseListUnsubscribe(raw: string | null | undefined): { url?: string; mailto?: string } {
  if (!raw) return {};
  const value = raw.length > 8000 ? raw.slice(0, 8000) : raw;
  // RFC 2369: a comma-separated list of <angle-bracketed> URIs. Header folding leaves stray whitespace inside.
  const entries = [...value.matchAll(/<([^<>]*)>/g)].map((match) => match[1]!.replace(/\s+/g, ""));
  const out: { url?: string; mailto?: string } = {};
  for (const entry of entries) {
    if (!out.url && /^https:\/\//i.test(entry)) out.url = entry;
    if (!out.mailto && /^mailto:/i.test(entry)) {
      const address = entry.slice(7).split("?")[0]!;
      let decoded = address;
      try {
        decoded = decodeURIComponent(address);
      } catch {
        // keep the raw form; it will fail the check below if it is not an address
      }
      if (isValidEmail(decoded)) out.mailto = `mailto:${entry.slice(7)}`;
    }
  }
  return out;
}

/**
 * Build the typed `Message.headers` from raw header name/value pairs. Names
 * are matched case-insensitively; when a header repeats, the first wins, except
 * that every `Content-Type` is looked at for a calendar part.
 * Returns undefined when none of the headers the app reads is present, so a
 * plain person-to-person email carries no `headers` at all.
 */
export function parseMessageHeaders(raw: Iterable<{ name: string; value: string }> | Record<string, string | null | undefined> | null | undefined): MessageHeaders | undefined {
  if (!raw) return undefined;
  const pairs: { name: string; value: string }[] =
    Symbol.iterator in Object(raw)
      ? [...(raw as Iterable<{ name: string; value: string }>)]
      : Object.entries(raw as Record<string, string | null | undefined>).map(([name, value]) => ({ name, value: value ?? "" }));
  const get = (wanted: string) => {
    const hit = pairs.find((pair) => String(pair?.name ?? "").toLowerCase() === wanted && String(pair.value ?? "").trim());
    return hit ? String(hit.value).trim() : undefined;
  };

  const headers: MessageHeaders = {};
  const unsubscribe = parseListUnsubscribe(get("list-unsubscribe"));
  if (unsubscribe.url || unsubscribe.mailto) {
    headers.listUnsubscribe = unsubscribe;
    if (/list-unsubscribe\s*=\s*one-click/i.test(get("list-unsubscribe-post") ?? "")) headers.listUnsubscribe.oneClick = true;
  }
  const listId = get("list-id");
  if (listId) headers.listId = listId.replace(/\s+/g, " ").slice(0, 300);
  const precedence = get("precedence");
  if (precedence) headers.precedence = precedence.toLowerCase().slice(0, 40);
  const autoSubmitted = get("auto-submitted");
  if (autoSubmitted) headers.autoSubmitted = autoSubmitted.split(";")[0]!.trim().toLowerCase().slice(0, 40);
  const calendar = calendarMark(pairs);
  if (calendar) headers.calendar = calendar;
  return Object.keys(headers).length > 0 ? headers : undefined;
}

/**
 * True when the headers say a machine answered on someone's behalf: an
 * out-of-office note, a vacation responder, a delivery receipt. This is not
 * an answer from the person, so it must not count as one.
 * (`Auto-Submitted: no` means a person sent it.)
 */
export function isAutoReply(message: Pick<Message, "headers">): boolean {
  const { autoSubmitted, precedence } = message.headers ?? {};
  if (autoSubmitted && autoSubmitted !== "no") return true;
  return precedence === "auto_reply" || precedence === "auto-reply";
}

/** True when the headers mark the email as mailing-list or bulk mail. */
export function isListMail(message: Pick<Message, "headers">): boolean {
  const { listId, precedence, listUnsubscribe } = message.headers ?? {};
  return Boolean(listId) || Boolean(listUnsubscribe) || precedence === "bulk" || precedence === "list" || precedence === "junk";
}

/** A one-line preview of a body: whitespace collapsed, quoted lines dropped, cut to `max` characters. */
export function makeSnippet(bodyText: string | null | undefined, max = 140): string {
  const text = (bodyText ?? "")
    .slice(0, 4000)
    .split(/\r?\n/)
    .filter((line) => !/^\s*>/.test(line))
    .map(withoutMarks)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
