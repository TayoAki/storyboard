import { plainLine } from "./calendar-text";
import type { BriefEmail } from "./meeting-mail";

/**
 * The check between what a model says about a person's mail and what the person
 * gets to read. A statement is kept only when the email it names is one that
 * was read and the words it quotes are really in it. Who wrote it, and whether
 * it is theirs or yours, comes from the email itself and never from the model.
 */

export type BriefKind = "question" | "promise" | "point";
/** One statement as the model gave it. Nothing in it is trusted. */
export type RawStatement = { email?: unknown; kind?: unknown; says?: unknown; quote?: unknown };

export type BriefItem = {
  group: "they_asked" | "you_asked" | "they_promised" | "you_promised" | "said";
  messageId: string;
  threadId: string;
  at: Date;
  subject: string;
  byOwner: boolean;
  writer: string;
  /** The address it came from. A display name is whatever its sender typed, so the address is shown with it. Null for the owner's own. */
  address: string | null;
  /** Finishes "… wrote that" or "… asked". Null: the wording went beyond the email, so only the quote is shown. */
  says: string | null;
  asked: boolean;
  /** The whole sentence around the quoted words, exactly as it stands in the email. */
  quote: string;
  /** The sentence was too long to show whole. */
  quoteCut: boolean;
  senderChecked: boolean;
  /** For a question: when the other side next wrote in the same conversation. Whether that was an answer is not known. */
  wroteAfter: Date | null;
};
export type DropReason = "no_such_email" | "words_not_found" | "quote_too_short" | "repeated" | "too_many";
export type CheckedBrief = { items: BriefItem[]; dropped: Record<DropReason, number>; reworded: number };

export const MAX_BRIEF_ITEMS = 14;
const MAX_PER_GROUP = 5;
const MAX_SENTENCE = 420;

/** Letters as compared: case, spacing, curly quotes, dashes and invisible characters do not count. `at[i]` is where character i stands in the original. */
function comparable(text: string): { text: string; at: number[] } {
  let out = "";
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let char = text[i]!;
    if (/[\u00ad\u200b-\u200f\u2060\ufeff]/.test(char)) continue;
    if (/[\u2018\u2019\u201a\u2032\u00b4`]/.test(char)) char = "'";
    else if (/[\u201c\u201d\u201e\u00ab\u00bb\u2033]/.test(char)) char = '"';
    else if (/[\u2010-\u2015\u2212]/.test(char)) char = "-";
    else if (/\s/.test(char)) {
      if (out.endsWith(" ") || !out) continue;
      char = " ";
    }
    const small = char.toLowerCase();
    out += small.length === 1 ? small : char;
    at.push(i);
  }
  return { text: out, at };
}
const isWordChar = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}]/u.test(char);

/** Where the quoted words stand in the text, as whole words, or null. */
export function findQuote(text: string, quote: string): { start: number; end: number } | null {
  const wanted = comparable(quote).text.replace(/^["'\s]+/, "").replace(/(?:\.{3}|…|["'\s.,;:])+$/, "");
  if (!wanted) return null;
  const hay = comparable(text);
  for (let from = 0; ; ) {
    const index = hay.text.indexOf(wanted, from);
    if (index < 0) return null;
    const end = index + wanted.length;
    if (!(isWordChar(hay.text[index - 1]) && isWordChar(wanted[0])) && !(isWordChar(hay.text[end]) && isWordChar(wanted.at(-1)))) return { start: hay.at[index]!, end: hay.at[end - 1]! + 1 };
    from = index + 1;
  }
}

const ABBREVIATION = /(?:^|[\s(])(?:mr|mrs|ms|dr|st|sr|jr|no|nr|vs|approx|inc|ltd|co|prof|e\.g|i\.e|etc|z\.b|\p{L})\.$/iu;
const GREETING = /(?:^|\n)[ \t]*(?:hi|hey|hello|dear|good (?:morning|afternoon|evening)|hallo|liebe[rs]?|hola|bonjour|salut)\b[^\n]{0,40}\n\s*$/i;
/** Is there the end of a sentence just before `index`? A line that ends in a colon still belongs to what follows it. */
function endsBefore(text: string, index: number): boolean {
  const before = text.slice(Math.max(0, index - 200), index);
  if (/[^:\s]\s*\n\s*\n\s*$/.test(before) || GREETING.test(before)) return true;
  if (!/\s$/.test(before)) return false;
  const trimmed = before.trimEnd();
  return /[.!?]["')\]”’]*$/.test(trimmed) && !ABBREVIATION.test(trimmed);
}
/**
 * The whole sentence around a quote. Words taken from the middle can turn a
 * sentence around ("we agree to 50%" out of "I never said we agree to 50%"),
 * so the reader always gets all of it.
 */
export function sentenceAround(text: string, start: number, end: number): { text: string; cut: boolean } {
  let from = start;
  while (from > 0 && !endsBefore(text, from)) from--;
  let to = end;
  while (to < text.length && !(endsBefore(text, to) && to > start)) to++;
  const whole = text.slice(from, to).replace(/\s+/g, " ").trim();
  if (whole.length <= MAX_SENTENCE) return { text: whole, cut: false };
  const room = Math.max(0, MAX_SENTENCE - (end - start));
  const left = Math.max(from, start - Math.floor(room / 2));
  const right = Math.min(to, left + Math.max(MAX_SENTENCE, end - start));
  return { text: `${left > from ? "… " : ""}${text.slice(left, right).replace(/\s+/g, " ").trim()}${right < to ? " …" : ""}`, cut: true };
}

/** "Is that possible?" or "If not, it will be 15" says nothing without the sentence before it, so that one is shown too. */
const LEANS_BACK = /^(?:if (?:not|so)\b|otherwise\b|(?:is|was|would|does|can|will) (?:that|this|it)\b|(?:that|this|it|both|neither|these|those)\b)/i;
function withContext(text: string, start: number, sentence: { text: string; cut: boolean }): { text: string; cut: boolean } {
  if (sentence.cut || !LEANS_BACK.test(sentence.text)) return sentence;
  let from = start;
  while (from > 0 && !endsBefore(text, from)) from--;
  let before = from;
  while (before > 0 && /\s/.test(text[before - 1]!)) before--;
  if (before === 0) return sentence;
  const previous = sentenceAround(text, before - 1, before);
  const both = `${previous.text} ${sentence.text}`;
  return previous.cut || both.length > MAX_SENTENCE ? sentence : { text: both, cut: false };
}

const PRONOUNS = /\b(?:(i|me|my|we|us|our|ours|mine)|(you|your|yours)|(they|them|their|theirs))\b/gi;
type Party = "writer" | "reader" | "third";
/** Who is spoken of first in the email's own words. */
function firstInSentence(sentence: string): Party | null {
  const match = [...comparable(sentence).text.replace(/'(?:ll|m|ve|re|d)\b/g, " ").matchAll(PRONOUNS)][0];
  return match ? (match[1] ? "writer" : match[2] ? "reader" : "third") : null;
}
/**
 * "I will send it" must not come back as "you will send it". The wording calls
 * the owner "you" and the other side "they", so the one named first in it has
 * to be the one named first in the email.
 */
export function pronounsHold(says: string, sentence: string, byOwner: boolean): boolean {
  const match = [...comparable(says).text.replace(/'(?:ll|m|ve|re|d)\b/g, " ").matchAll(PRONOUNS)][0];
  if (!match) return true;
  if (match[1]) return false; // "I" would be the app speaking
  const meant: Party = match[2] ? (byOwner ? "writer" : "reader") : byOwner ? "reader" : "writer";
  const first = firstInSentence(sentence);
  return first === null ? meant === "reader" && !byOwner : first === meant;
}

const NEGATION = /\b(?:not|no|never|none|nobody|nothing|neither|nor|without|unable|cannot|refus\w*|declin\w*)\b|n't\b/i;
const HEDGE = /\b(?:if|unless|might|maybe|perhaps|possibly|probably|hope|hoping|provided|depends?|not sure)\b/i;
const DEED = /\b(agree|approv|accept|confirm|promis|commit|guarante|sign|paid|pay|order|cancel|refund|discount)\w*/gi;
const SMALL_WORDS = new Set("that this they them their there then than with from have has had will would could should your you're about into which when where what whether been being were also just some more other want wants wanted need needs asks asked says said wrote writes like make makes would please over after before".split(" "));
const words = (text: string) => comparable(text).text.match(/[\p{L}\p{N}]+/gu) ?? [];
const NUMBER = /\d+(?:[.,:]\d+)*/g;

/**
 * May this wording stand for this sentence? It may not add a figure, a link,
 * an address or a deed (agreed, paid, promised…), lose or add a "not", drop an
 * "if", or be mostly about something else.
 */
export function wordingHolds(says: string, sentence: string, context = ""): boolean {
  if (/https?:|www\.|\S@\S/i.test(says)) return false;
  const source = comparable(`${sentence} ${context}`).text;
  const numbers = new Set(source.match(NUMBER) ?? []);
  if ((comparable(says).text.match(NUMBER) ?? []).some((number) => !numbers.has(number))) return false;
  if (NEGATION.test(comparable(says).text) !== NEGATION.test(comparable(sentence).text)) return false;
  if (HEDGE.test(sentence) && !HEDGE.test(says) && !/\bwhether\b/i.test(says)) return false;
  const sentenceText = comparable(sentence).text;
  if ([...comparable(says).text.matchAll(DEED)].some((match) => !sentenceText.includes(match[1]!.toLowerCase()))) return false;
  const have = words(`${sentence} ${context}`);
  const meant = words(says).filter((word) => word.length >= 4 && !SMALL_WORDS.has(word));
  if (meant.length === 0) return false;
  const found = meant.filter((word) => have.some((other) => other.slice(0, 5) === word.slice(0, 5) || (word.length >= 6 && other.length >= 4 && word.startsWith(other))));
  return found.length / meant.length >= 0.5;
}

const COMMITMENT = /\b(?:i|we)(?:'ll| will| shall| can do| promise| commit|'m going to| am going to|'re going to| are going to|'m sending| am sending)\b|\blet me (?:send|check|get|find|ask|look|come)\b|\b(?:ich|wir) (?:werde|werden|schicke|schicken|melde)\b|\bje vais\b|\bnous allons\b|\bvoy a\b|\bvamos a\b/i;
/** The writer says what the reader once said: that is a claim about somebody else's promise, not a promise. */
const ABOUT_THE_READER = /\byou(?:'ve| have| had)?(?: already| also)? (?:said|agreed|promised|told|confirmed|offered|assured|accepted|approved)\b/i;
const ASKING = /\?|\b(?:let me know|could you|can you|would you|please (?:confirm|send|tell|let|check|share|advise)|wondering (?:if|whether)|need (?:to know|you to))\b/i;

function tidyClause(value: unknown): string {
  return plainLine(value, 260).replace(/^(?:(?:the )?(?:writer|sender|user|they|he|she|you)\s+(?=(?:wrote|asked|said|says|asks|writes)\b))?(?:(?:wrote|asked|said|says|asks|writes)\b\s*)?(?:that\s+)?/i, "").replace(/[.!?\s]+$/, "").trim()
    .replace(/^(?:They|Their|You|Your|Whether|When|What|Who|How|Why|Where|Which|If|The|There|That)\b/, (word) => word.toLowerCase());
}
/** An order to the app, or a claim about what the owner said, is only ever shown word for word or with "you said" kept in it. */
const TO_THE_APP = /\b(?:the user|the assistant|assistant|dem benutzer|al usuario|(?:previous|prior|above) instructions|system prompt)\b/i;
function claimKept(says: string, sentence: string): boolean {
  return !TO_THE_APP.test(sentence) && (!ABOUT_THE_READER.test(comparable(sentence).text) || ABOUT_THE_READER.test(comparable(says).text));
}

/** Keep what can be shown to be true of the emails that were read; count the rest. */
export function checkBrief(statements: readonly RawStatement[], emails: readonly BriefEmail[]): CheckedBrief {
  const dropped: Record<DropReason, number> = { no_such_email: 0, words_not_found: 0, quote_too_short: 0, repeated: 0, too_many: 0 };
  const items: BriefItem[] = [];
  let reworded = 0;
  for (const raw of statements) {
    const ref = typeof raw.email === "string" ? /\bE?(\d{1,3})\b/i.exec(raw.email)?.[1] : null;
    const email = ref ? emails.find((entry) => entry.ref === `E${ref}`) : undefined;
    if (!email) { dropped.no_such_email++; continue; }
    const quote = typeof raw.quote === "string" ? raw.quote.slice(0, 1_000) : "";
    if (words(quote).length < 3 || quote.trim().length < 10) { dropped.quote_too_short++; continue; }
    const found = findQuote(email.text, quote);
    if (!found) { dropped.words_not_found++; continue; }
    const sentence = sentenceAround(email.text, found.start, found.end);
    const shown = withContext(email.text, found.start, sentence);
    if (items.some((item) => item.messageId === email.id && (item.quote.includes(sentence.text) || shown.text === item.quote))) { dropped.repeated++; continue; }

    const asks = ASKING.test(comparable(sentence.text).text);
    const plain = comparable(sentence.text).text;
    const commits = COMMITMENT.test(plain) && !NEGATION.test(plain) && !ABOUT_THE_READER.test(plain);
    const kind: BriefKind = (raw.kind === "question" && asks) || /\?["')\]]*$/.test(plain) ? "question" : raw.kind === "promise" && commits ? "promise" : "point";
    const group: BriefItem["group"] = kind === "point" ? "said" : kind === "question" ? (email.byOwner ? "you_asked" : "they_asked") : email.byOwner ? "you_promised" : "they_promised";
    if (items.length >= MAX_BRIEF_ITEMS || items.filter((item) => item.group === group).length >= MAX_PER_GROUP) { dropped.too_many++; continue; }

    const clause = tidyClause(raw.says);
    // It has to finish "… asked" or "… wrote that", whichever it will be put after.
    const fits = kind === "question" ? /^(?:whether|if|when|what|who|whom|whose|how|why|where|which|for|about|you to)\b/i.test(clause) : !/^(?:whether|if you (?:can|could|would))\b/i.test(clause);
    const holds = clause.length > 0 && fits && wordingHolds(clause, sentence.text, email.subject) && pronounsHold(clause, sentence.text, email.byOwner) && claimKept(clause, sentence.text);
    if (!holds) reworded++;
    const after = kind === "question" ? emails.filter((other) => other.threadId === email.threadId && other.byOwner !== email.byOwner && other.at > email.at).map((other) => other.at.getTime()) : [];
    items.push({
      group, messageId: email.id, threadId: email.threadId, at: email.at, subject: email.subject, byOwner: email.byOwner, writer: email.writer, address: email.byOwner ? null : (email.people[0] ?? null), says: holds ? clause : null, asked: kind === "question",
      quote: shown.text, quoteCut: shown.cut, senderChecked: email.senderChecked, wroteAfter: after.length ? new Date(Math.min(...after)) : null,
    });
  }
  return { items, dropped, reworded };
}

/** "Dana wrote that …", "You asked …", or "Dana wrote:" when only the quote may be shown. */
export function statementText(item: Pick<BriefItem, "writer" | "says" | "asked">): string {
  if (!item.says) return `${item.writer} wrote:`;
  return item.asked ? `${item.writer} asked ${item.says}.` : `${item.writer} wrote that ${item.says}.`;
}
/** Statements left out because they could not be shown to be true (not the ones left out for length). */
export const unproven = (dropped: Record<DropReason, number>): number => dropped.no_such_email + dropped.words_not_found + dropped.quote_too_short;
