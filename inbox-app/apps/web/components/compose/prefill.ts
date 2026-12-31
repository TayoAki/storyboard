/**
 * What a reply, a reply to all, or a forward starts with. Pure functions of
 * the original message as the mail provider reports it: no React, no I/O.
 *
 * Recipients always come from the original message, never from a web request.
 */

/** The parts of a message the prefill reads. A `Message` from @app/core fits. */
export type OriginalMessage = {
  id: string;
  threadId: string;
  from: { name?: string; email: string };
  to: string[];
  cc?: string[];
  subject: string;
  bodyText: string;
  receivedAt: Date;
  isOutbound: boolean;
};

export type ComposeMode = "new" | "reply" | "replyAll" | "forward" | "draft";

export type Prefill = {
  to: string[];
  cc: string[];
  subject: string;
  body: string;
  /** Set for a reply: the draft goes on the original's conversation. */
  inReplyToMessageId?: string;
};

/** Marks where the user's own text ends and the original begins, in a reply and in a forward. */
export const FORWARD_MARKER = "---------- Forwarded message ----------";
/** The most original text carried into a reply or a forward. Longer originals are cut, and the cut is stated. */
export const MAX_QUOTED_CHARS = 30_000;
const CUT_NOTE = "[The rest of the original message was left out because it is long.]";

const ADDRESS = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:".]{2,}$/;
export const cleanAddress = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const address = value.trim().toLowerCase();
  return address.length <= 254 && ADDRESS.test(address) ? address : null;
};

/** Valid addresses in order, lower-cased, without repeats and without anything in `exclude`. */
export function uniqueAddresses(list: Iterable<unknown>, exclude: Iterable<string> = []): string[] {
  const seen = new Set([...exclude].map((address) => address.trim().toLowerCase()));
  const out: string[] = [];
  for (const entry of list) {
    const address = cleanAddress(entry);
    if (!address || seen.has(address)) continue;
    seen.add(address);
    out.push(address);
  }
  return out;
}

const PREFIX = /^\s*((re|fwd?|aw|wg)\s*:\s*)+/i;
const bare = (subject: string | null | undefined) => (subject ?? "").replace(PREFIX, "").trim();

/** "Re: Subject", with any pile of earlier "Re:" and "Fwd:" removed first. */
export const replySubject = (subject: string | null | undefined) => `Re: ${bare(subject) || "(no subject)"}`;
export const forwardSubject = (subject: string | null | undefined) => `Fwd: ${bare(subject) || "(no subject)"}`;

const pad = (n: number) => String(n).padStart(2, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "3 May 2026, 14:05 UTC". Always UTC, so the same message quotes the same way wherever the server runs. */
export function formatWhen(date: Date | null | undefined): string {
  if (!date || Number.isNaN(date.getTime())) return "an unknown date";
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}, ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`;
}

const oneLine = (text: string) => text.replace(/[\r\n]+/g, " ").trim();
/** "Dana Smith <dana@acme.test>", or the address alone, or "an unknown sender". */
export function formatSender(from: { name?: string; email: string } | null | undefined): string {
  const email = oneLine(from?.email ?? "");
  const name = oneLine(from?.name ?? "");
  if (!email) return name || "an unknown sender";
  return name ? `${name} <${email}>` : email;
}

function clipOriginal(text: string | null | undefined): string {
  const body = (text ?? "").replace(/\r\n?/g, "\n").trimEnd();
  return body.length > MAX_QUOTED_CHARS ? `${body.slice(0, MAX_QUOTED_CHARS).trimEnd()}\n\n${CUT_NOTE}` : body;
}

/** The first line of the quoted part of a reply. `ownText` in checks.ts looks for the same shape. */
export const attributionLine = (message: Pick<OriginalMessage, "from" | "receivedAt">) => `On ${formatWhen(message.receivedAt)}, ${formatSender(message.from)} wrote:`;

/** The original below a line saying who wrote it and when, each line marked with ">". */
export function quoteOriginal(message: Pick<OriginalMessage, "from" | "receivedAt" | "bodyText">): string {
  const lines = clipOriginal(message.bodyText).split("\n");
  const quoted = lines.map((line) => (line.startsWith(">") ? `>${line}` : line ? `> ${line}` : ">")).join("\n");
  return `${attributionLine(message)}\n${quoted}`;
}

/**
 * Reply, or reply to all.
 *
 * Reply goes to the sender. Reply to all adds everyone else on To, and keeps
 * Cc on Cc. The account owner's own address is never a recipient, nobody is
 * listed twice, and someone on To is not repeated on Cc. Replying to a
 * message the owner sent goes to the people it was sent to.
 */
export function replyPrefill(message: OriginalMessage, ownerEmail: string, all: boolean): Prefill {
  const owner = [ownerEmail];
  let to: string[];
  let cc: string[] = [];
  if (message.isOutbound) {
    to = uniqueAddresses(message.to ?? [], owner);
    if (all) cc = uniqueAddresses(message.cc ?? [], [...owner, ...to]);
  } else {
    to = uniqueAddresses(all ? [message.from?.email, ...(message.to ?? [])] : [message.from?.email], owner);
    if (all) cc = uniqueAddresses(message.cc ?? [], [...owner, ...to]);
  }
  return { to, cc, subject: replySubject(message.subject), body: `\n\n${quoteOriginal(message)}`, inReplyToMessageId: message.id };
}

/** Forward: no recipients yet, and the original's text under a short summary of its headers. It starts a new conversation. */
export function forwardPrefill(message: OriginalMessage): Prefill {
  const to = uniqueAddresses(message.to ?? []);
  const cc = uniqueAddresses(message.cc ?? []);
  const headers = [
    FORWARD_MARKER,
    `From: ${formatSender(message.from)}`,
    `Date: ${formatWhen(message.receivedAt)}`,
    `Subject: ${oneLine(message.subject ?? "") || "(no subject)"}`,
    to.length > 0 ? `To: ${to.join(", ")}` : null,
    cc.length > 0 ? `Cc: ${cc.join(", ")}` : null,
  ].filter((line): line is string => line !== null);
  return { to: [], cc: [], subject: forwardSubject(message.subject), body: `\n\n${headers.join("\n")}\n\n${clipOriginal(message.bodyText)}` };
}

/** `?to=` on a new email: the valid addresses in it, at most `max`. */
export function parseToParam(value: string | string[] | undefined, max = 50): string[] {
  const text = Array.isArray(value) ? value.join(",") : (value ?? "");
  return uniqueAddresses(text.split(/[,;\s]+/)).slice(0, max);
}

/**
 * Where to go after sending or discarding. Only a path on this site is
 * accepted: it must start with one "/", and may not be an API route. Anything
 * else (another site, "//host", a scheme, a backslash trick) becomes /mail.
 */
export function safeReturnTo(value: unknown, fallback = "/mail"): string {
  const text = Array.isArray(value) ? value[0] : value;
  if (typeof text !== "string" || text.length > 2000) return fallback;
  if (!/^\/(?![/\\])/.test(text) || /[\\\u0000-\u001f\u007f]/.test(text)) return fallback;
  try {
    const url = new URL(text, "http://site.invalid");
    if (url.origin !== "http://site.invalid") return fallback;
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return fallback;
    // Normalising can itself produce "//host" (from "/..//host"), so the result is checked again.
    const path = `${url.pathname}${url.search}${url.hash}`;
    return /^\/(?![/\\])/.test(path) ? path : fallback;
  } catch {
    return fallback;
  }
}

/** The address's domain, lower-cased, or null. */
export const domainOf = (address: string | null | undefined): string | null => {
  const at = (address ?? "").lastIndexOf("@");
  return at > 0 ? (address as string).slice(at + 1).trim().toLowerCase() || null : null;
};

/** Every domain that already takes part in a conversation: senders, recipients, and the owner's. */
export function threadDomains(messages: Pick<OriginalMessage, "from" | "to" | "cc">[], ownerEmail: string): string[] {
  const domains = new Set<string>();
  const add = (address: string | null | undefined) => {
    const domain = domainOf(cleanAddress(address));
    if (domain) domains.add(domain);
  };
  add(ownerEmail);
  for (const message of messages) {
    add(message.from?.email);
    for (const address of message.to ?? []) add(address);
    for (const address of message.cc ?? []) add(address);
  }
  return [...domains].sort();
}
