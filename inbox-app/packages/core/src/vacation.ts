import type { Message } from "./types";

/** Who gets the vacation reply. */
export const VACATION_AUDIENCES = ["known", "everyone"] as const;
export type VacationAudience = (typeof VACATION_AUDIENCES)[number];
export const VACATION_LIMITS = { body: 5000, name: 80, capMin: 1, capMax: 200, capDefault: 50, days: 366 } as const;

/** An email older than this when it is processed gets no reply: it would answer something long past. */
const FRESH_MS = 24 * 3_600_000;

export type VacationFacts = {
  now: Date;
  startsAt: Date;
  endsAt: Date | null;
  audience: VacationAudience;
  /** The mailbox's own addresses, lower case. */
  own: string[];
  /** Why the email counts as sent by a machine or to a list, or null for a person writing. */
  automated: string | null;
  /** The user asked not to see this sender. */
  blocked: boolean;
  /** A rule sends this person an answer or an email about this very message. */
  answeredByRule: boolean;
  /** The user has written to this person, or to their company, before. Looked up only when it matters. */
  known: () => Promise<boolean>;
};

/**
 * Why this email gets no vacation reply, or null when it should get one. The
 * two limits that need a lock (once per person, and the daily cap) are checked
 * where the reply is recorded. When in doubt, no reply.
 */
export async function vacationSkip(message: Message, facts: VacationFacts): Promise<string | null> {
  const from = message.from.email.trim().toLowerCase();
  if (message.isOutbound || facts.own.includes(from)) return "It is your own email";
  if (facts.now < facts.startsAt || (facts.endsAt && facts.now >= facts.endsAt)) return "You are not away";
  if (message.receivedAt < facts.startsAt) return "It arrived before you left";
  if (facts.now.getTime() - message.receivedAt.getTime() > FRESH_MS) return "It arrived more than a day ago";
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(from)) return "It has no usable sender address";
  if (facts.automated) return facts.automated;
  if (message.headers?.calendar) return "It is calendar mail";
  if (!message.authPass) return "The sender could not be verified";
  // Mail that does not name the user came through a list, a group or a blind copy.
  if (![...message.to, ...(message.cc ?? [])].some((address) => facts.own.includes(address.trim().toLowerCase()))) return "It was not addressed to you directly";
  if (facts.blocked) return "You blocked this sender";
  if (facts.answeredByRule) return "One of your rules answers this email";
  if (facts.audience === "known" && !(await facts.known())) return "You have never written to this person";
  return null;
}
