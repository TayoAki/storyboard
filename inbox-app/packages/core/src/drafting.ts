import { sanitizeTemplateValue } from "./lead";

/**
 * Drafting in the user's voice: pure helpers. No I/O, no model.
 *
 * Two kinds of text meet here and must stay apart:
 *  - the user's own settings (profile, saved replies, facts): trusted, shown to
 *    the model as instructions, but still capped in size;
 *  - the incoming email: untrusted. It is only ever *read* here, to pick which
 *    saved replies and facts are relevant. Nothing taken from the email is
 *    copied into the text these functions return for the model.
 */

export * from "./drafting-example";

export type Formality = "formal" | "neutral" | "relaxed";
export type ReplyLength = "short" | "medium" | "detailed";

export type WritingProfile = {
  /** Off: nothing from the profile, saved replies or facts is given to the model. */
  enabled: boolean;
  yourName: string | null;
  company: string | null;
  greeting: string | null;
  signOff: string | null;
  formality: Formality;
  length: ReplyLength;
  /** Languages the user replies in; the first is the fallback. */
  languages: string[];
  neverSay: string | null;
  about: string | null;
  signature: string | null;
  /** How the user writes, learned from their sent mail and approved by them. */
  learnedStyle: string | null;
};

export const EMPTY_PROFILE: WritingProfile = {
  enabled: true, yourName: null, company: null, greeting: null, signOff: null, formality: "neutral", length: "short",
  languages: [], neverSay: null, about: null, signature: null, learnedStyle: null,
};

export const PROFILE_LIMITS = { yourName: 80, company: 80, greeting: 60, signOff: 80, neverSay: 400, about: 600, signature: 300, learnedStyle: 600, languages: 6, language: 30 } as const;
export const REPLY_LIMITS = { title: 80, body: 2000, useWhen: 200, tags: 8, tag: 30, perAccount: 200 } as const;
export const FACT_LIMITS = { title: 80, body: 500, perAccount: 200 } as const;

/** What "learn my style" reads and sends. The screen states these numbers before the user starts, so they live in one place. */
export const STYLE_READING = { threads: 20, emails: 12, charsPerEmail: 600, totalChars: 6000, minEmails: 3, descriptionChars: PROFILE_LIMITS.learnedStyle } as const;

export type SavedReply = { id: string; title: string; body: string; tags: string[]; useWhen: string | null };
export type Fact = { id: string; title: string; body: string; onlyIfAsked: boolean };

/** True when the profile has anything to tell the model. */
export function profileHasContent(profile: WritingProfile): boolean {
  return Boolean(
    profile.yourName || profile.company || profile.greeting || profile.signOff || profile.neverSay || profile.about || profile.signature ||
      profile.learnedStyle || profile.languages.length > 0 || profile.formality !== "neutral" || profile.length !== "short",
  );
}

// ---- words -----------------------------------------------------------------

// Words that say nothing about the topic, for the languages the app is used in
// (English, Spanish, French, German, Portuguese, Italian, Dutch), written without accents.
const STOPWORDS = new Set(
  `the and for are but not you your yours with have has had this that these those from was were will would can could should about into over
   our out their them they there here what when where which who whom how why any all some more most very just also than then too been being
   its his her him she per let get got may might must shall does did doing done please thanks thank hello dear regards best kind sincerely
   una uno unos unas los las del para por con sin que como pero este esta estos estas ese esa esos esas hay muy mas sus mis nos son ser estar
   gracias hola saludos usted ustedes cuando donde cual quien porque
   les des une dans pour par avec sans sur sous que qui quoi dont mais est sont ete etre avoir vous nous ils elles ces cet cette mes tes ses nos vos leur leurs
   bonjour merci cordialement tres plus aussi comme quand
   der die das den dem des ein eine einen einem einer eines und oder aber nicht mit von fur auf aus bei nach uber unter ist sind war waren wird werden
   kann konnen ich sie wir ihr ihre ihren ihrem unser unsere mein meine auch noch nur sehr hallo danke bitte grusse wie was wann wer
   uma uns umas dos das nos nas pelo pela com sem que como mas este esta esse essa sao ser estar voce voces obrigado obrigada ola quando onde
   gli dei delle della dello degli nel nella con senza che come sono essere avere questo questa quello quella grazie ciao saluti quando dove
   het een van voor met zonder dat dit deze die maar niet zijn was waren wordt worden kan kunnen jij wij hun ons onze ook nog heel hallo dank groeten`
    .split(/\s+/)
    .filter(Boolean),
);

// Endings removed so "price", "prices" and "pricing", or "Rechnung" and "Rechnungen", count as the same word.
const ENDINGS = ["ings", "ing", "ies", "es", "ed", "en", "er", "s"];
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

function stem(word: string): string {
  let out = word;
  // More than once, so "gardens" and "garden" end up the same.
  for (let pass = 0; pass < 3; pass++) {
    const ending = ENDINGS.find((candidate) => out.length - candidate.length >= 4 && out.endsWith(candidate));
    if (!ending) break;
    out = ending === "ies" ? `${out.slice(0, -3)}y` : out.slice(0, -ending.length);
  }
  if (out.length >= 5 && out.endsWith("e")) out = out.slice(0, -1);
  return out.length >= 5 && out.endsWith("y") ? `${out.slice(0, -1)}i` : out;
}

/** Lower-case, without accents: "Öffnungszeiten" and "offnungszeiten" compare equal. */
export function normalizeText(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/ß/g, "ss");
}

/**
 * The topic words of a text with the form each was written in: normalised,
 * without filler words, with endings removed. Chinese, Japanese and Korean
 * have no spaces, so they are cut into overlapping pairs of characters.
 */
function topicEntries(text: string, max = 400): { word: string; written: string }[] {
  const entries: { word: string; written: string }[] = [];
  for (const written of text.normalize("NFC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []) {
    if (entries.length >= max) break;
    const raw = normalizeText(written);
    if (CJK.test(raw)) {
      const chars = [...raw];
      if (chars.length === 1) entries.push({ word: raw, written });
      for (let i = 0; i + 1 < chars.length; i++) entries.push({ word: chars[i]! + chars[i + 1]!, written: chars[i]! + chars[i + 1]! });
      continue;
    }
    if (raw.length < 3 || STOPWORDS.has(raw) || /^\d+$/.test(raw)) continue;
    entries.push({ word: stem(raw), written });
  }
  return entries;
}

/** The topic words of a text, in order: what two texts are compared by. */
export const topicWords = (text: string, max = 400): string[] => topicEntries(text, max).map((entry) => entry.word);

// ---- retrieval -------------------------------------------------------------

export type IncomingEmail = { subject: string; bodyText: string };
export type Picked<T> = {
  item: T;
  score: number;
  /** Topic words the email shares with the item (at most 6), as the user wrote them in the item. Never the email's own text. */
  matched: string[];
};

type Weighted = Map<string, { weight: number; written: string }>;
function weigh(parts: [text: string, weight: number][]): Weighted {
  const out: Weighted = new Map();
  for (const [text, weight] of parts) {
    for (const { word, written } of topicEntries(text)) {
      const seen = out.get(word);
      if (!seen || seen.weight < weight) out.set(word, { weight, written: seen?.written ?? written });
    }
  }
  return out;
}

// A request, in the app's languages, for the "do not share unless asked" facts.
const ASKING = /[?¿？]|\b(can|could|would|please|what|how|when|where|which|send|tell|share|wie|was|wann|welche|konnen|konnten|bitte|combien|pouvez|quel|quelle|quels|comment|cuanto|cuanta|cual|puede|pueden|favor|quanto|quanta|qual|pode|potete|puo|kunt|hoeveel|graag)\b/;

/** True when the email reads as a question or a request. */
export const looksLikeAsking = (email: IncomingEmail): boolean => ASKING.test(normalizeText(`${email.subject}\n${email.bodyText.slice(0, 4000)}`));

const MIN_SCORE = 1.5;

/**
 * Rank items against an email by shared topic words. Words in a title or a
 * tag count for most, then a "use when" note, then the body; words in the
 * subject for more than words in the email's text, and a word that appears in
 * few of the user's items counts for more than one that appears in most.
 * Deterministic: the same input always gives the same order.
 */
function rank<T>(email: IncomingEmail, items: T[], describe: (item: T) => { strong: string[]; note?: string; body: string }, needsStrong: (item: T) => boolean): Picked<T>[] {
  if (items.length === 0) return [];
  const mail = weigh([[email.subject.slice(0, 300), 2], [email.bodyText.slice(0, 4000), 1]]);
  if (mail.size === 0) return [];
  const docs = items.map((item) => {
    const { strong, note, body } = describe(item);
    return { item, words: weigh([[strong.join("\n"), 3], [note ?? "", 2], [body, 1]]) };
  });
  const seenIn = new Map<string, number>();
  for (const doc of docs) for (const word of doc.words.keys()) seenIn.set(word, (seenIn.get(word) ?? 0) + 1);

  const picked: (Picked<T> & { index: number })[] = [];
  docs.forEach((doc, index) => {
    const shared: { word: string; value: number; strong: boolean }[] = [];
    for (const [word, { weight, written }] of doc.words) {
      const inMail = mail.get(word)?.weight;
      if (!inMail) continue;
      const rarity = Math.log(1 + docs.length / (seenIn.get(word) ?? 1)) / Math.log(1 + docs.length);
      shared.push({ word: written, value: weight * inMail * (0.5 + rarity), strong: weight >= 3 });
    }
    const hasStrong = shared.some((entry) => entry.strong);
    // One chance word in a note or a long body is not relevance: need a title or tag word, or two shared words.
    if (!hasStrong && (shared.length < 2 || needsStrong(doc.item))) return;
    const score = shared.reduce((sum, entry) => sum + entry.value, 0);
    if (score < MIN_SCORE) return;
    shared.sort((a, b) => b.value - a.value || a.word.localeCompare(b.word));
    picked.push({ item: doc.item, score: Math.round(score * 100) / 100, matched: shared.slice(0, 6).map((entry) => entry.word), index });
  });
  picked.sort((a, b) => b.score - a.score || a.index - b.index);
  return picked.map(({ index: _index, ...rest }) => rest);
}

export type ContextBudget = { maxReplies: number; maxFacts: number; replyChars: number; factChars: number; perReplyChars: number; perFactChars: number };
/** Sized so profile, saved replies and facts each fit one draft-context section (2,000 characters) with room for their headings. */
export const DEFAULT_BUDGET: ContextBudget = { maxReplies: 3, maxFacts: 5, replyChars: 1400, factChars: 900, perReplyChars: 600, perFactChars: 300 };

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…` : text);

export type SuppliedReply = Picked<SavedReply> & { text: string };
export type SuppliedFact = Picked<Fact> & { text: string };
export type DraftSelection = { replies: SuppliedReply[]; facts: SuppliedFact[] };

/**
 * The few saved replies and facts worth giving the model for one email, in
 * order of relevance, cut to a strict character budget.
 *
 * A fact marked "do not share unless asked" is supplied only when the email
 * reads as a question or request *and* mentions the fact's title.
 */
export function selectDraftContext(
  email: IncomingEmail,
  library: { replies: SavedReply[]; facts: Fact[] },
  profile: Pick<WritingProfile, "yourName" | "company"> = { yourName: null, company: null },
  budget: ContextBudget = DEFAULT_BUDGET,
): DraftSelection {
  const asking = looksLikeAsking(email);
  const rankedReplies = rank(email, library.replies, (reply) => ({ strong: [reply.title, reply.tags.join(" ")], note: reply.useWhen ?? "", body: reply.body }), () => false);
  const rankedFacts = rank(
    email,
    library.facts.filter((fact) => !fact.onlyIfAsked || asking),
    (fact) => ({ strong: [fact.title], body: fact.body }),
    (fact) => fact.onlyIfAsked,
  );

  const replies: SuppliedReply[] = [];
  let left = budget.replyChars;
  for (const entry of rankedReplies) {
    if (replies.length >= budget.maxReplies) break;
    // Everything printed for the item counts: its title, its "use when" note and the punctuation around them.
    const heading = entry.item.title.length + (entry.item.useWhen?.length ?? 0) + 24;
    const full = replyForPrompt(entry.item.body, profile);
    const text = cut(full, Math.min(budget.perReplyChars, left - heading));
    if (text !== full && text.length < 40) continue; // too little room left to be useful
    left -= text.length + heading;
    replies.push({ ...entry, text });
  }
  const facts: SuppliedFact[] = [];
  left = budget.factChars;
  for (const entry of rankedFacts) {
    if (facts.length >= budget.maxFacts) break;
    const full = oneLine(entry.item.body);
    const text = cut(full, Math.min(budget.perFactChars, left - entry.item.title.length - 6));
    if (text !== full && text.length < 20) continue;
    left -= text.length + entry.item.title.length + 6;
    facts.push({ ...entry, text });
  }
  return { replies, facts };
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

// ---- placeholders ----------------------------------------------------------

/** Placeholders a saved reply may use. The first two come from the other person; the rest from the user's profile. */
export const REPLY_PLACEHOLDERS = [
  { key: "first_name", meaning: "The other person's first name" },
  { key: "name", meaning: "The other person's full name" },
  { key: "my_name", meaning: "Your name, from your writing profile" },
  { key: "my_company", meaning: "Your company, from your writing profile" },
] as const;
const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;

/** Placeholders in a text that the app does not know. */
export function unknownPlaceholders(text: string): string[] {
  const known = new Set<string>(REPLY_PLACEHOLDERS.map((entry) => entry.key));
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((match) => match[1]!).filter((key) => !known.has(key)))];
}

/**
 * A name taken from someone else's email, made safe to place in text the user
 * may send: the app's template-value rules (one line, no links, no markup,
 * short), and then letters only, so it cannot carry an address, a number to
 * call or punctuation that reads as an instruction.
 */
export function safePersonName(value: string | null | undefined): string {
  const cleaned = sanitizeTemplateValue(value ?? undefined, "");
  if (/@|\.(com|net|org|io|co)\b/i.test(cleaned)) return "";
  const letters = cleaned.replace(/[^\p{L}\p{M}' -]/gu, " ").replace(/\s+/g, " ").trim();
  // A real name is a few short words. Anything longer is a sentence, not a name.
  const words = letters.split(" ").filter(Boolean);
  if (words.length === 0 || words.length > 4 || words.some((word) => word.length > 20)) return "";
  return letters.slice(0, 40);
}

/** Fill a saved reply for a person to read or send (the composer, a preview). Unknown placeholders are removed. */
export function renderSavedReply(body: string, values: { name?: string | null; myName?: string | null; myCompany?: string | null }): string {
  const name = safePersonName(values.name);
  const filled: Record<string, string> = {
    first_name: name ? name.split(" ")[0]! : "there",
    name: name || "there",
    my_name: sanitizeTemplateValue(values.myName ?? undefined, ""),
    my_company: sanitizeTemplateValue(values.myCompany ?? undefined, ""),
  };
  return body.replace(PLACEHOLDER, (_, key: string) => filled[key] ?? "");
}

/**
 * A saved reply as the model sees it. The user's own placeholders are filled;
 * the other person's name is *not* copied in (it is email text): it becomes a
 * slot the model fills from the email it is answering.
 */
export function replyForPrompt(body: string, profile: Pick<WritingProfile, "yourName" | "company">): string {
  const filled: Record<string, string> = {
    first_name: "[sender's first name]",
    name: "[sender's name]",
    my_name: sanitizeTemplateValue(profile.yourName ?? undefined, ""),
    my_company: sanitizeTemplateValue(profile.company ?? undefined, ""),
  };
  return body.replace(PLACEHOLDER, (_, key: string) => filled[key] ?? "").replace(/\n{3,}/g, "\n\n").trim();
}

// ---- text for the model ----------------------------------------------------

export const PROFILE_CONTEXT_MAX = 1900;
const TONE: Record<Formality, string> = {
  formal: "formal and courteous: full sentences, no contractions, no slang, no exclamation marks",
  neutral: "polite and plain, neither stiff nor chatty",
  relaxed: "relaxed and friendly, as to someone you know; contractions are fine",
};
const LENGTH: Record<ReplyLength, string> = {
  short: "short: two to four sentences, straight to the point",
  medium: "medium: one or two short paragraphs",
  detailed: "detailed: answer every point raised, in clearly separated short paragraphs",
};

/**
 * Said with every profile: without it, a friendly tone makes the model agree to
 * things nobody told it ("yes, we do install those").
 */
export const GROUNDING_RULE =
  "Only state what the guidance, the saved replies and the facts given here say. If the email asks about a service, price, time, availability or policy that they do not cover, do not answer or confirm it: say the user will check and come back to them. Never guess, and never repeat a claim just because the email makes it.";

/**
 * The profile as instructions for the model, or null when there is nothing to
 * say. With `hasLibrary` (the user keeps saved replies or facts) the grounding
 * rule is given even when the profile itself is empty. Never longer than
 * PROFILE_CONTEXT_MAX.
 */
export function formatProfileContext(profile: WritingProfile, opts: { hasLibrary?: boolean } = {}): string | null {
  if (!profile.enabled) return null;
  if (!profileHasContent(profile)) return opts.hasLibrary ? GROUNDING_RULE : null;
  const lines: string[] = ["These are the user's own instructions for how every reply is written. Follow them.", GROUNDING_RULE];
  const who = [profile.yourName, profile.company].filter(Boolean).join(", ");
  if (who) lines.push(`Write as: ${oneLine(who)}.`);
  lines.push(`Tone: ${TONE[profile.formality]}.`, `Length: ${LENGTH[profile.length]}.`);
  if (profile.greeting) {
    const greeting = oneLine(profile.greeting).replace(PLACEHOLDER, (_, key: string) => (key === "name" ? "[sender's name]" : key === "first_name" ? "[sender's first name]" : ""));
    lines.push(`Greeting: start the way the user does: "${greeting}" (put the sender's first name where a name belongs; when the name is unclear, greet without one).`);
  }
  if (profile.signOff) lines.push(`Sign-off: end with "${oneLine(profile.signOff)}" (its natural equivalent when the reply is in another language).`);
  if (profile.languages.length > 0) {
    const list = profile.languages.map(oneLine).join(", ");
    lines.push(`Language: reply in the language of the email when it is one of: ${list}. Otherwise reply in ${oneLine(profile.languages[0]!)}.`);
  }
  if (profile.neverSay) lines.push(`Never say or promise any of this: ${cut(oneLine(profile.neverSay), PROFILE_LIMITS.neverSay)}`);
  if (profile.signature) lines.push("Signature: after the sign-off, add these lines exactly as written and nothing after them:", cut(profile.signature.trim(), PROFILE_LIMITS.signature));
  else lines.push("Do not invent a signature, a phone number or a job title.");
  // The two free-text parts take what room is left, the user's own words first.
  let left = PROFILE_CONTEXT_MAX - lines.join("\n").length;
  for (const [label, value] of [["About the user", profile.about], ["How the user usually writes (from their own sent mail, approved by them)", profile.learnedStyle]] as const) {
    if (!value || left < label.length + 60) continue;
    const line = `${label}: ${cut(oneLine(value), left - label.length - 3)}`;
    lines.push(line);
    left -= line.length + 1;
  }
  return lines.join("\n").slice(0, PROFILE_CONTEXT_MAX);
}

export function formatRepliesContext(replies: SuppliedReply[]): string | null {
  if (replies.length === 0) return null;
  return [
    "Saved replies the user wrote for emails like this one. If one answers the email, base the reply on it: keep its facts and wording, and change only what the email makes necessary. If none fits, ignore them. Where a saved reply shows [sender's first name], use the sender's first name, or greet without a name when it is unclear.",
    ...replies.map((reply, index) => `${index + 1}. "${oneLine(reply.item.title)}"${reply.item.useWhen ? ` (use when: ${oneLine(reply.item.useWhen)})` : ""}\n${reply.text}`),
  ].join("\n\n");
}

export function formatFactsContext(facts: SuppliedFact[]): string | null {
  if (facts.length === 0) return null;
  const open = facts.filter((fact) => !fact.item.onlyIfAsked);
  const guarded = facts.filter((fact) => fact.item.onlyIfAsked);
  const line = (fact: SuppliedFact) => `- ${oneLine(fact.item.title)}: ${fact.text}`;
  return [
    "Facts the user has confirmed. For prices, times, dates, policies and promises these facts, the saved replies and the guidance are the only source of truth: state nothing of that kind that is not written there. If the email asks about something they do not cover, say the user will check and come back to them; never guess.",
    ...open.map(line),
    ...(guarded.length ? ["Share the following only if the email asks for exactly this, and then only what was asked:", ...guarded.map(line)] : []),
  ].join("\n");
}
