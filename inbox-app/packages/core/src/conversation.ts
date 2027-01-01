import type { DecisionSource, Message, Rule, RuleMatch } from "./types";

/** Where an email stands in its conversation, and what rules did earlier in it. Pure: the app supplies the records and the thread. */

/** Which emails of a conversation a rule looks at: every one, only the first, or those that came before the user wrote anything in it. */
export type ThreadScope = "every" | "first" | "until_replied";
export const THREAD_SCOPES = ["every", "first", "until_replied"] as const satisfies readonly ThreadScope[];
export type MatchOrigin = Exclude<DecisionSource, "thread">;

type ConversationSettings = Required<Pick<Rule, "threadScope" | "keepConversation" | "answerEveryTime">>;
/**
 * What a new rule starts with. Once the user has joined a conversation, a rule
 * stays out of it: leaving mail in the inbox does less harm than archiving or
 * answering inside a live exchange.
 */
export const NEW_RULE_CONVERSATION: ConversationSettings = { threadScope: "until_replied", keepConversation: true, answerEveryTime: false };
/** Every email on its own: rules made before conversations were known, and lead rules, whose notifications a mailbox often puts in one conversation. */
export const EACH_ON_ITS_OWN: ConversationSettings = { threadScope: "every", keepConversation: false, answerEveryTime: true };

export type RecordedMatch = {
  ruleId: string | null;
  source: DecisionSource;
  origin?: MatchOrigin | null;
  reason: string;
  confidence: number | null;
  /** The rule was edited after this match, so the match no longer speaks for it. */
  ruleChanged?: boolean;
};

/** What the app has on record about another email of the conversation. */
export type ConversationRecord = {
  messageId: string;
  /** Null on records made before the time was stored. */
  receivedAt: Date | null;
  /** When the record was written. An email is never recorded before it arrived. */
  recordedAt: Date;
  /** Written by the user: sent from the mailbox, and not by a rule on its own. */
  byUser: boolean;
  /** Any mail sent from the mailbox, by the user or by a rule. */
  outbound: boolean;
  subject: string;
  /** The rules were checked against it and gave an answer, "no rule" included. */
  judged: boolean;
  matches: RecordedMatch[];
  /** Rules with an action on it that a person undid, rejected or cancelled. */
  correctedRules: string[];
  /** Rules that wrote a draft or a reply for it. */
  answeredRules: string[];
};

/** One email of the thread as the mailbox has it. */
export type ThreadEntry = { id: string; at: Date; byUser: boolean };

export type ConversationSource = {
  /** The app's own records of the other emails in the conversation. */
  records(): Promise<ConversationRecord[]>;
  /** The conversation as the mailbox has it. Null when it could not be read. Called only when the records do not settle a question. */
  thread(): Promise<ThreadEntry[] | null>;
};

/** Surely arrived before the message. */
export function isEarlier(record: Pick<ConversationRecord, "receivedAt" | "recordedAt">, message: Pick<Message, "receivedAt">): boolean {
  return (record.receivedAt ?? record.recordedAt).getTime() < message.receivedAt.getTime();
}

/** Mail services name a conversation after its first email. */
const startsThread = (message: Message) => Boolean(message.id) && message.threadId === message.id;

/** Is it the first email of its conversation? Null: it could not be found out. */
export async function isFirst(message: Message): Promise<boolean | null> {
  if (startsThread(message)) return true;
  if (!message.conversation) return null;
  if ((await message.conversation.records()).some((record) => isEarlier(record, message))) return false;
  const thread = await message.conversation.thread();
  return thread && !thread.some((other) => other.id !== message.id && other.at.getTime() < message.receivedAt.getTime());
}

/** Had the user written in the conversation before this email came? Null: it could not be found out. */
export async function userTookPart(message: Message): Promise<boolean | null> {
  if (startsThread(message)) return false;
  if (!message.conversation) return null;
  if ((await message.conversation.records()).some((record) => record.byUser && isEarlier(record, message))) return true;
  const thread = await message.conversation.thread();
  return thread && thread.some((other) => other.byUser && other.id !== message.id && other.at.getTime() < message.receivedAt.getTime());
}

export type HeldBackWhy = "not_first" | "replied" | "unknown";
/** A rule that was left out only because of where the email stands in its conversation. */
export type HeldBack = { ruleId: string; ruleName: string; why: HeldBackWhy };

export const HELD_BACK_TEXT: Record<HeldBackWhy, string> = {
  not_first: "it only looks at the first email of a conversation, and this is a later one",
  replied: "it stops once you have written in a conversation, and you had",
  unknown: "the rest of the conversation could not be read, so it is not known whether the rule may act here",
};
export const heldBackSentence = (held: HeldBack[]) => held.map((entry) => `“${entry.ruleName}” was not used: ${HELD_BACK_TEXT[entry.why]}`).join(". ");

/** Why the rule may not look at this email, or null when it may. What cannot be found out is never guessed: the rule stays out. */
export async function scopeProblem(rule: Rule, message: Message): Promise<HeldBackWhy | null> {
  const scope = rule.threadScope ?? "every";
  if (scope === "every") return null;
  if (scope === "first") {
    const first = await isFirst(message);
    return first === null ? "unknown" : first ? null : "not_first";
  }
  const replied = await userTookPart(message);
  return replied === null ? "unknown" : replied ? "replied" : null;
}

const PREFIX = /^\s*(?:re|fwd?|aw|wg|sv|vs|antw|tr|rv|res|enc|odp|ynt)\s*(?:\[\d+\]|\(\d+\))?\s*:\s*/i;
/** A subject without "Re:", "Fwd:" and their relatives, for comparing. */
export function threadSubject(subject: string): string {
  let text = subject;
  while (PREFIX.test(text)) text = text.replace(PREFIX, "");
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

/** How a match was first made. One that continues a conversation counts as what it continues; when that is not known, as the AI's. */
export function originOf(match: { source: DecisionSource; origin?: MatchOrigin | null }): MatchOrigin {
  if (match.source !== "thread") return match.source;
  return match.origin === "static" || match.origin === "pattern" || match.origin === "user" ? match.origin : "model";
}

const time = (record: ConversationRecord) => (record.receivedAt ?? record.recordedAt).getTime();

/**
 * The match that continues what the rule did with the email before this one,
 * or null when the rule has to be judged afresh: it did not handle that email,
 * the subject changed, the rule was edited since, or a person took back
 * anything it did in this conversation. The caller has already checked the
 * rule's fixed conditions and exceptions.
 */
export function continuedMatch(rule: Rule, message: Message, records: ConversationRecord[]): RuleMatch | null {
  if (!rule.keepConversation) return null;
  const before = records.filter((record) => record.judged && !record.outbound && isEarlier(record, message)).sort((a, b) => time(a) - time(b));
  const last = before.at(-1);
  const match = last?.matches.find((entry) => entry.ruleId === rule.id);
  if (!last || !match || match.ruleChanged) return null;
  if (threadSubject(last.subject) !== threadSubject(message.subject)) return null;
  if (records.some((record) => record.correctedRules.includes(rule.id))) return null;
  const origin = originOf(match);
  return {
    rule, source: "thread", origin, confidence: origin === "model" ? (match.confidence ?? 0) : 1,
    reason: match.source === "thread" ? match.reason : `This rule handled the email before it in the same conversation. The reason then: ${match.reason}`,
  };
}

/** Did this rule already write a draft or a reply in the conversation, for whichever of its emails? */
export async function alreadyAnswered(rule: Rule, message: Message): Promise<boolean> {
  if (rule.answerEveryTime !== false || !message.conversation) return false;
  return (await message.conversation.records()).some((record) => record.answeredRules.includes(rule.id));
}
export const ALREADY_ANSWERED = "This rule already answered in this conversation";
