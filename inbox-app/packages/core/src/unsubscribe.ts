import type { Message } from "./types";

/**
 * Pure helpers for the senders screen: finding an unsubscribe link in an
 * email body, checking that a stored link is safe to show, and deciding which
 * senders are worth a look. No network here; how the app unsubscribes by
 * itself, without opening a page, is in unsubscribe-way.ts.
 */

export type UnsubscribeLink = { url: string; host: string };

const MAX_URL_LENGTH = 2000;
/** How many characters may sit between the word and the link that follows it ("Unsubscribe here: <link>"). */
const BEFORE_GAP = 40;
/** The same for a word after the link ("<link> to unsubscribe"). Shorter: label-then-link is the usual order. */
const AFTER_GAP = 24;
const WINDOW = 200;
/** A private or made-up top-level name: never a public unsubscribe page. */
const PRIVATE_SUFFIX = new Set(["localhost", "local", "internal", "intranet", "lan", "home", "corp", "invalid"]);

/** Words that mean "unsubscribe" in the text around a link. */
const TEXT_KEYWORD =
  /unsubscribe|opt[\s-]?out|stop receiving|no longer (?:wish|want) to receive|(?:email|mail|notification|subscription) preferences|manage (?:your )?(?:subscription|preferences)|d[ée]sabonner|d[ée]sinscri|abbestellen|abmelden|darse de baja|cancelar (?:la |su |tu )?(?:suscripci[oó]n|subscri[cç][aã]o|inscri[cç][aã]o)|disiscriv|annulla(?:re)? (?:l')?iscrizione|afmelden|uitschrijven/gi;

/** The same idea inside the link's own path or query. The host name is never trusted for this. */
const URL_KEYWORD = /unsubscribe|unsub\b|unsub[_/-]|opt[-_]?out|desabon|abbestellen|abmelden/i;

const HOST_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The host of a link that is safe to show as an unsubscribe link, or null.
 * Safe means: https only, no user name or password, no port, a normal public
 * host name (not an IP address, not a single word such as "localhost"), and
 * no control characters. International names are shown in their punycode
 * form, so a look-alike domain cannot pass for a familiar one.
 */
export function unsubscribeHost(value: string | null | undefined): string | null {
  if (!value || value.length > MAX_URL_LENGTH) return null;
  if (/[\s\u0000-\u001f\u007f\\<>"'`]/.test(value)) return null;
  if (!/^https:\/\/[^/]/i.test(value)) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) return null;
  const host = parsed.hostname.toLowerCase();
  const labels = host.split(".");
  if (labels.length < 2 || host.length > 253) return null;
  if (!labels.every((label) => HOST_LABEL.test(label))) return null;
  // A last label made of digits means an IP address (or something shaped like one).
  if (/^\d+$/.test(labels[labels.length - 1]!)) return null;
  if (PRIVATE_SUFFIX.has(labels[labels.length - 1]!)) return null;
  return host;
}

export const isSafeUnsubscribeUrl = (value: string | null | undefined): boolean => unsubscribeHost(value) !== null;

type Candidate = { raw: string; start: number; end: number };

const decodeEntities = (text: string) => text.replace(/&amp;/gi, "&").replace(/&#0*38;/g, "&").replace(/&#x0*26;/gi, "&");

/** Every "scheme://…" run in the text, whatever the scheme, so a bad one still marks a boundary. */
function findUrls(body: string): Candidate[] {
  const out: Candidate[] = [];
  const pattern = /\b[a-z][a-z0-9+.-]{1,15}:\/\/[^\s<>"'`]+/gi;
  for (const match of body.matchAll(pattern)) {
    let raw = match[0];
    // Sentence punctuation and closing brackets after a link are not part of it.
    for (;;) {
      const last = raw[raw.length - 1]!;
      if (/[.,;:!?*_~|]/.test(last)) raw = raw.slice(0, -1);
      else if (last === ")" && !balanced(raw, "(", ")")) raw = raw.slice(0, -1);
      else if (last === "]" && !balanced(raw, "[", "]")) raw = raw.slice(0, -1);
      else if (last === "}" && !balanced(raw, "{", "}")) raw = raw.slice(0, -1);
      else break;
    }
    out.push({ raw, start: match.index, end: match.index + raw.length });
  }
  return out;
}

const balanced = (text: string, open: string, close: string) => text.split(open).length >= text.split(close).length;

type Anchor = { text: string; tagStart: number; tagEnd: number };

/** HTML links, `<a href="URL">words</a>`, keyed by where the URL starts. */
function findAnchors(body: string): Map<number, Anchor> {
  const anchors = new Map<number, Anchor>();
  const pattern = /<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]{0,300}?)<\/a\s*>/gi;
  for (const match of body.matchAll(pattern)) {
    const offset = match.index + match[0].indexOf(match[2]!);
    anchors.set(offset, { text: match[3]!.replace(/<[^>]*>/g, " "), tagStart: match.index, tagEnd: match.index + match[0].length });
  }
  return anchors;
}

/**
 * Characters between the link and the nearest keyword, or null when there is
 * none close enough. A separator in the gap ("Unsubscribe | Privacy: <link>")
 * means the word labels something else.
 */
function nearestKeyword(text: string, from: "end" | "start", maxGap = Infinity): number | null {
  let best: number | null = null;
  for (const match of text.matchAll(TEXT_KEYWORD)) {
    const gap = from === "end" ? text.slice(match.index + match[0].length) : text.slice(0, match.index);
    if (gap.length > maxGap || /[|•·]/.test(gap)) continue;
    if (best === null || gap.length < best) best = gap.length;
  }
  return best;
}

/**
 * The text next to a link with markup removed, cut at the nearest paragraph
 * or sentence break, so a word in another sentence does not count.
 */
function clean(text: string, keep: "end" | "start"): string {
  const parts = text.replace(/<[^>]*>/g, " ").split(/\n[ \t]*\n|[.!?](?=\s)/);
  return keep === "end" ? parts[parts.length - 1]! : parts[0]!;
}

/**
 * Find the unsubscribe link in an email body, or null when there is none we
 * are sure about. A link qualifies only if it is a safe https link (see
 * unsubscribeHost) AND either its own path says "unsubscribe" or the word (or
 * an equivalent in a few other languages) sits right next to it in the same
 * paragraph, with no other link in between. When several qualify, the one
 * closest to the word wins; ties go to the last one, because unsubscribe
 * links live in the footer. Being careful matters more than finding every
 * link: a wrong link would send the user somewhere they did not mean to go.
 *
 * This reads the body only. `findMessageUnsubscribeLink` checks the
 * List-Unsubscribe header first, which is the reliable source.
 */
export function findUnsubscribeLink(bodyText: string | null | undefined): UnsubscribeLink | null {
  if (!bodyText) return null;
  const body = bodyText.length > 200_000 ? bodyText.slice(-200_000) : bodyText;
  const urls = findUrls(body);
  if (urls.length === 0) return null;
  const anchors = findAnchors(body);

  let best: { link: UnsubscribeLink; score: number } | null = null;
  urls.forEach((candidate, index) => {
    // A link glued to the end of another address ("data:text/html,https://…") is not a link of its own.
    if (/[a-z][a-z0-9+.-]*:\S+$/i.test(body.slice(Math.max(0, candidate.start - 80), candidate.start))) return;
    const url = decodeEntities(candidate.raw);
    const host = unsubscribeHost(url);
    if (!host) return;

    let score: number | null = null;
    const parsed = new URL(url);
    if (URL_KEYWORD.test(decodeURIComponentSafe(parsed.pathname + parsed.search))) score = 0;

    // For an HTML link the words are its own text and what surrounds the whole tag.
    const anchor = anchors.get(candidate.start);
    if (anchor && nearestKeyword(anchor.text, "start") !== null) score = 0;

    const previousEnd = index > 0 ? urls[index - 1]!.end : 0;
    const beforeRaw = body.slice(Math.max(previousEnd, candidate.start - WINDOW), anchor ? anchor.tagStart : candidate.start);
    // Words inside an earlier link describe that link, not this one.
    const before = clean(beforeRaw.split(/<\/a\s*>/i).pop()!, "end");
    const beforeDistance = nearestKeyword(before, "end", BEFORE_GAP);
    if (beforeDistance !== null) score = Math.min(score ?? Infinity, beforeDistance);

    const nextStart = index + 1 < urls.length ? urls[index + 1]!.start : body.length;
    const afterFrom = anchor ? anchor.tagEnd : candidate.end;
    const afterRaw = body.slice(afterFrom, Math.max(afterFrom, Math.min(nextStart, afterFrom + WINDOW)));
    const after = clean(afterRaw.split(/<a\b/i)[0]!.split("\n")[0]!, "start");
    const afterDistance = nearestKeyword(after, "start", AFTER_GAP);
    // The word after a link counts for less than the word before it.
    if (afterDistance !== null) score = Math.min(score ?? Infinity, afterDistance * 2 + 10);

    if (score === null) return;
    if (!best || score <= best.score) best = { link: { url, host }, score };
  });
  return best ? (best as { link: UnsubscribeLink }).link : null;
}

export type MessageUnsubscribeLink = UnsubscribeLink & { source: "header" | "body" };

/**
 * The unsubscribe link for a message: the https link in its List-Unsubscribe
 * header when there is one and it passes the same safety checks as a body
 * link (`unsubscribeHost`: https only, public host name, no credentials, no
 * port), otherwise the link found in the body, otherwise null. A header link
 * that fails the checks is ignored, never "repaired"; mailto entries are not
 * links and are never returned here.
 */
export function findMessageUnsubscribeLink(message: Pick<Message, "bodyText" | "headers">): MessageUnsubscribeLink | null {
  const fromHeader = message.headers?.listUnsubscribe?.url;
  const host = unsubscribeHost(fromHeader);
  if (fromHeader && host) return { url: fromHeader, host, source: "header" };
  const fromBody = findUnsubscribeLink(message.bodyText);
  return fromBody ? { ...fromBody, source: "body" } : null;
}

function decodeURIComponentSafe(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The part after the @, lower-cased. Empty when the address has none. */
export function senderDomain(email: string): string {
  const at = email.lastIndexOf("@");
  return at < 0 ? "" : email.slice(at + 1).trim().toLowerCase();
}

/**
 * An address that can go in a rule's "from" list: one @, no spaces, and none
 * of the characters the rule engine uses to separate entries.
 */
export function isBlockableAddress(email: string): boolean {
  return email.length <= 254 && /^[^\s,|@]+@[^\s,|@]+\.[^\s,|@]+$/.test(email);
}

export type SenderFacts = {
  /** Emails ever seen from the sender. */
  total: number;
  /** Emails in the last 30 days. */
  recent: number;
  /** Emails a rule archived on its own. */
  archived: number;
  /** Emails that matched a rule which left them in the inbox. */
  keptByRule: number;
  hasUnsubscribeLink: boolean;
};

export type Suggestion = { score: number; reasons: string[] };

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * Is this sender worth a look? Returns a score for ranking and the reasons in
 * plain words, or null. A sender is suggested when they write often and the
 * mail looks unwanted: most of it was archived, or no rule ever kept one.
 * A single email is never enough.
 */
export function suggestSender(facts: SenderFacts): Suggestion | null {
  const { total, recent, archived, keptByRule, hasUnsubscribeLink } = facts;
  if (total < 3) return null;
  const archivedShare = archived / total;
  const mostlyArchived = archivedShare >= 0.6;
  const neverKept = keptByRule === 0;
  const frequent = recent >= 3 || total >= 8;
  if (!frequent) return null;
  if (!mostlyArchived && !(neverKept && hasUnsubscribeLink)) return null;

  const reasons = [recent > 0 ? `${plural(recent, "email")} in the last 30 days` : `${plural(total, "email")} so far, none in the last 30 days`];
  if (archived === total) reasons.push(total === 2 ? "Both were archived" : `All ${total} were archived`);
  else if (mostlyArchived) reasons.push(`${archived} of ${total} were archived`);
  if (neverKept) reasons.push("No rule has kept one in your inbox");
  if (hasUnsubscribeLink) reasons.push("Has an unsubscribe link");

  const score = recent * 2 + Math.min(total, 50) * 0.5 + archivedShare * 10 + (neverKept ? 3 : 0) + (hasUnsubscribeLink ? 5 : 0);
  return { score: Math.round(score * 10) / 10, reasons };
}
