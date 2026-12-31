import { plainLine } from "./calendar-text";
import { isAutoReply, isListMail } from "./headers";
import type { Message } from "./types";

/**
 * Which emails a meeting's preparation may be written from, and which words in
 * them are the writer's own. Pure: the caller reads the mailbox.
 *
 * An email counts only when a person of the meeting wrote it to the owner, or
 * the owner wrote it to a person of the meeting. Everything else is left out,
 * also when the address of such a person appears somewhere in it.
 */

export const BRIEF_LIMITS = {
  /** People of one meeting whose mail is looked at. */
  people: 12,
  /** Conversations opened for each person, newest first. */
  threadsPerPerson: 15,
  /** Emails a brief is written from, newest first. */
  emails: 24,
  /** Characters of one email that are read, and of all together. */
  charsPerEmail: 2_000,
  charsTotal: 30_000,
} as const;

export type MeetingPerson = { email: string; name: string };
export type BriefEmail = {
  /** "E1", "E2", … as shown to the model, newest first. */
  ref: string;
  id: string;
  threadId: string;
  /** The owner sent it. */
  byOwner: boolean;
  /** Who it is with: the writer, or for the owner's own email the people of the meeting it went to. */
  people: string[];
  /** What the writer is called on screen. Never "you" for somebody else. */
  writer: string;
  at: Date;
  subject: string;
  /** The writer's own words, without quoted and forwarded mail, cut to the limit. */
  text: string;
  /** Only the beginning was read. */
  cut: boolean;
  /** False when the mail service could not confirm the sender. Always true for the owner's own. */
  senderChecked: boolean;
};
export type LeftOut = {
  /** Written by, or only to, people who are not in the meeting. */
  otherPeople: number;
  /** Lists, automatic answers, calendar mail. */
  automatic: number;
  /** Claims to be from the owner but was received, not sent. */
  notReallyYours: number;
  /** Nothing in it was written by its sender: only quoted or forwarded text. */
  onlyQuoted: number;
  /** Older than the period or beyond the number read. */
  beyondLimit: number;
};
export type BriefMail = { emails: BriefEmail[]; leftOut: LeftOut };

// "On 3 May, Dana wrote:" in five languages, separator lines, and the header block mail programs put above quoted mail.
const QUOTE_LINE = /^(?:on\b.{0,200}\bwrote ?:|el\b.{0,200}\bescribi[oó] ?:|le\b.{0,200}\ba [ée]crit ?:|am\b.{0,200}\bschrieb\b.{0,120}:|op\b.{0,200}\bschreef\b.{0,120}:|-{2,} ?(?:original message|forwarded message|mensaje original|mensaje reenviado|message d'origine|message transf[ée]r[ée]|urspr[uü]ngliche nachricht|weitergeleitete nachricht).*|begin forwarded message ?:|_{5,}|(?:from|von|de|van) ?: .+)$/i;
const QUOTE_OPENING = /^(?:on|el|le|am|op)\b.{4,200}$/i;

/** The part of an email its sender wrote: everything from the first sign of quoted or forwarded mail on is cut. */
export function ownWords(bodyText: string): string {
  const lines = bodyText.replace(/\r\n?/g, "\n").split("\n");
  const own: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (QUOTE_LINE.test(line)) break;
    // Mail programs break a long "On … wrote:" over two or three lines.
    if (QUOTE_OPENING.test(line) && [2, 3].some((count) => i + count <= lines.length && QUOTE_LINE.test(lines.slice(i, i + count).map((part) => part.trim()).join(" ")) && !lines.slice(i + 1, i + count).some((part) => !part.trim()))) break;
    if (line.startsWith(">")) continue;
    own.push(lines[i]!.trimEnd());
  }
  return own.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

const RESERVED_NAMES = /^(?:you|your ?self|me|my ?self|i|we|us|user|the user|owner|the owner|everyone|nobody|unknown|assistant|system|inbox app|the app|admin)$/i;
/**
 * What to call someone. A display name is chosen by its sender, so one that
 * could pass for the owner or the app is not used: the address is.
 */
export function personLabel(person: { email: string; name?: string | null }, ownerNames: readonly string[] = []): string {
  const email = person.email.toLowerCase();
  const name = plainLine(person.name ?? "", 60).replace(/[^\p{L}\p{M}\p{N}' .,&()-]/gu, "").replace(/\s+/g, " ").trim();
  const bare = name.replace(/[^\p{L}\p{N} ]/gu, "").trim();
  if (!/\p{L}/u.test(bare) || RESERVED_NAMES.test(bare)) return email;
  return ownerNames.some((own) => own.trim().toLowerCase() === name.toLowerCase()) ? email : name;
}

const lower = (list: readonly string[] | undefined) => (list ?? []).map((address) => address.trim().toLowerCase());

export type PickInput = {
  messages: readonly Message[];
  owner: string;
  ownerName?: string | null;
  people: readonly MeetingPerson[];
  /** Nothing older than this. */
  since: Date;
  /** Nothing from this moment on: a brief for a past meeting is not written from what came after it. */
  until?: Date | null;
};

export function pickBriefMail(input: PickInput): BriefMail {
  const owner = input.owner.toLowerCase();
  const people = new Map(input.people.map((person) => [person.email.toLowerCase(), person]));
  people.delete(owner);
  const leftOut: LeftOut = { otherPeople: 0, automatic: 0, notReallyYours: 0, onlyQuoted: 0, beyondLimit: 0 };
  const unique = [...new Map(input.messages.map((message) => [message.id, message])).values()].sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime() || a.id.localeCompare(b.id));
  const emails: BriefEmail[] = [];
  let total = 0;
  for (const message of unique) {
    const from = message.from.email.trim().toLowerCase();
    const to = [...lower(message.to), ...lower(message.cc)];
    const byOwner = message.isOutbound;
    // Received, but signed with the owner's address: forged, or sent from elsewhere. An own email that also came in to the owner cannot be told from a forged one.
    if ((!byOwner && from === owner) || (byOwner && to.includes(owner))) { leftOut.notReallyYours++; continue; }
    const withPeople = byOwner ? [...new Set(to.filter((address) => people.has(address)))] : people.has(from) ? [from] : [];
    if (withPeople.length === 0) { leftOut.otherPeople++; continue; }
    if (message.headers?.calendar || isAutoReply(message) || isListMail(message)) { leftOut.automatic++; continue; }
    if (message.receivedAt < input.since || (input.until && message.receivedAt >= input.until)) { leftOut.beyondLimit++; continue; }
    const whole = ownWords(message.bodyText);
    if (!whole) { leftOut.onlyQuoted++; continue; }
    const room = Math.min(BRIEF_LIMITS.charsPerEmail, BRIEF_LIMITS.charsTotal - total);
    if (emails.length >= BRIEF_LIMITS.emails || room < 200) { leftOut.beyondLimit++; continue; }
    const text = whole.slice(0, room);
    total += text.length;
    const known = people.get(from);
    emails.push({
      ref: `E${emails.length + 1}`, id: message.id, threadId: message.threadId, byOwner, people: withPeople, at: message.receivedAt, subject: plainLine(message.subject, 200), text, cut: text.length < whole.length,
      writer: byOwner ? "You" : personLabel({ email: from, name: known?.name || message.from.name }, [input.ownerName ?? "", owner.split("@")[0]!].filter(Boolean)),
      senderChecked: byOwner || message.authPass,
    });
  }
  return { emails, leftOut };
}

export type LastSaid = { email: string; theirs: SaidRef | null; yours: SaidRef | null; count: number };
export type SaidRef = { messageId: string; threadId: string; at: Date; subject: string; excerpt: string; cut: boolean; senderChecked: boolean };

const said = (email: BriefEmail): SaidRef => {
  const line = email.text.replace(/\s+/g, " ").trim();
  const excerpt = line.length <= 280 ? line : line.slice(0, 280).replace(/\s+\S*$/, "");
  return { messageId: email.id, threadId: email.threadId, at: email.at, subject: email.subject, excerpt, cut: excerpt.length < line.length || email.cut, senderChecked: email.senderChecked };
};
/** The newest email in each direction for each person, word for word. No model is involved. */
export function lastSaid(emails: readonly BriefEmail[], people: readonly MeetingPerson[]): LastSaid[] {
  return people.map((person) => {
    const address = person.email.toLowerCase();
    const mine = emails.filter((email) => email.people.includes(address));
    const theirs = mine.find((email) => !email.byOwner);
    const yours = mine.find((email) => email.byOwner);
    return { email: address, theirs: theirs ? said(theirs) : null, yours: yours ? said(yours) : null, count: mine.length };
  });
}
