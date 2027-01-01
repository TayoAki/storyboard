import { isAutoReply, isListMail, type Message, type Plan } from "@app/core";

/**
 * Reply tracking decisions. Pure: no database, no network, no clock (callers
 * pass `now`), so every branch can be unit tested.
 */
export type ReplyState = "needs_reply" | "waiting" | "unclassified" | "closed";
export type ClosedReason = "answered" | "done" | "not_needed" | "no_reply_expected" | "conversation_closed";
export type Urgency = "low" | "normal" | "high";
export const URGENCY_RANK: Record<Urgency, number> = { high: 0, normal: 1, low: 2 };

export type ReplyVerdict = { expectsReply: boolean; reason: string; urgency: Urgency };

const AUTOMATED_LOCAL =
  /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer[-_.]?daemon|postmaster|bounces?|notifications?|notify|newsletters?|news|alerts?|digest|updates?|marketing|promo(tions)?|automated|system|auto[-_.]?confirm)([-_.+].*)?$/i;
const AUTOMATED_ANYWHERE = /(no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon)/i;
const LIST_BODY = /\b(unsubscribe|manage (your )?(email )?preferences|view (this email )?in (your )?browser|you are receiving this (email|message) because)\b/i;

/** No-reply style addresses: nobody reads a reply sent there. */
export function isAutomatedAddress(email: string): boolean {
  const local = email.split("@")[0] ?? "";
  return AUTOMATED_LOCAL.test(local) || AUTOMATED_ANYWHERE.test(local);
}

/**
 * Returns why an email is automated or list mail, or null for a person
 * writing by hand. The headers decide first, because they are what the
 * sending system itself declared: `Auto-Submitted` (anything but "no") or
 * `Precedence: auto_reply` is an automatic reply; `List-Id`,
 * `List-Unsubscribe` or `Precedence: bulk|list|junk` is list mail. Without
 * those headers it falls back to the address and the footer text.
 */
export function automatedSenderReason(message: Pick<Message, "from" | "bodyText" | "headers">): string | null {
  if (isAutoReply(message)) return AUTO_REPLY_REASON;
  if (isAutomatedAddress(message.from.email)) return "Sent from an automated address";
  if (isListMail(message) || LIST_BODY.test(message.bodyText)) return "Mailing-list email";
  return null;
}

export const AUTO_REPLY_REASON = "Automatic reply (out of office or similar)";

/** True when the rules already dealt with the email as bulk mail, so no reply is owed. */
export function bulkHandledReason(plan: Plan | null): string | null {
  if (!plan || !plan.matched) return null;
  if (plan.rule.kind === "lead_source") return `Handled by the rule “${plan.rule.name}” (a lead notification)`;
  if (plan.actions.some((action) => action.type === "archive")) return `Archived by the rule “${plan.rule.name}”`;
  return null;
}

/** True when the cold-email filter took the email as outreach and was sure enough to act on its own. One it asks about stays on the list. */
export function coldHandledReason(plan: Plan | null, coldRuleId: string, confidenceThreshold: number): string | null {
  if (!plan?.matched) return null;
  const cold = (plan.matches ?? [plan]).find((match) => match.rule.id === coldRuleId);
  if (!cold || cold.rule.trustLevel === "suggest" || (cold.source === "model" && cold.confidence < confidenceThreshold)) return null;
  return "Judged to be cold outreach";
}

/** `entries` hold full addresses or "@domain" suffixes. */
export function isNeverTracked(email: string, entries: string[]): boolean {
  const address = email.trim().toLowerCase();
  return entries.some((entry) => {
    const value = entry.trim().toLowerCase();
    if (!value) return false;
    return value.startsWith("@") ? address.endsWith(value) : address === value;
  });
}

/** Cleans one "never track" entry. Returns null when it is neither an address nor an @domain. */
export function normalizeNeverTrackEntry(entry: string): string | null {
  const value = entry.trim().toLowerCase();
  if (/^@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(value)) return value;
  if (/^[^\s@]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(value)) return value;
  return null;
}

/** The part of a message its author wrote: drops quoted history and a trailing signature. */
export function ownText(body: string): string {
  const lines: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*>/.test(line)) continue;
    if (/^\s*On .{5,200} wrote:\s*$/i.test(line) || /^-{2,}\s*Original Message\s*-{2,}/i.test(line) || /^From: .+@/i.test(line)) break;
    if (/^--\s*$/.test(line)) break;
    lines.push(line);
  }
  return lines.join("\n").trim();
}

const CLOSING =
  /\b(no (need|reply|response|action) (to (reply|respond)|needed|required|necessary)|nothing (else|more|further) (is )?(needed|required)|no further (action|questions?)|all (set|sorted|good|done)|that('| i)s (all|everything)|that settles it|consider (it|this) (closed|done|resolved)|got it|received,? thanks?|sounds good|perfect,? thanks?|thanks?,? that (works|helps)|will do|noted)\b/i;
const THANKS_ONLY = /^(many |ok(ay)?,? |great,? |perfect,? )?(thanks|thank you|thx|cheers|much appreciated)( (so|very) much| a lot| again)?[\s,!.]*([a-z' -]{0,40})?[\s!.]*$/i;

/**
 * True when a message the user sent clearly ends the conversation, so nothing
 * is awaited: a short sign-off with no question and no request in it.
 */
export function closesConversation(body: string): boolean {
  const text = ownText(body);
  if (!text) return false;
  if (text.includes("?")) return false;
  if (text.length > 240) return false;
  if (/\b(please|could you|can you|let me know|send (me|us|over)|waiting (for|on)|look(ing)? forward|get back to (me|us)|by (monday|tuesday|wednesday|thursday|friday|tomorrow|eod|end of))\b/i.test(text)) return false;
  return THANKS_ONLY.test(text.replace(/\n+/g, " ")) || CLOSING.test(text);
}

export type TrackerSnapshot = { state: ReplyState; closedReason: ClosedReason | null; since: Date };

export type ReplyEvent =
  /** The user sent a message on the thread. */
  | { kind: "outbound"; at: Date; closes: boolean }
  /**
   * Mail from the other side that was not judged: bulk, automated or a never-track sender.
   * `autoReply` marks an automatic reply (out-of-office and the like, by its headers):
   * nobody has answered yet, so it never ends a wait.
   */
  | { kind: "inbound_skipped"; at: Date; reason: string; autoReply?: boolean }
  | { kind: "inbound_judged"; at: Date; verdict: ReplyVerdict }
  /** The model call failed; the thread is kept so it can be retried. */
  | { kind: "inbound_unjudged"; at: Date }
  | { kind: "user_done" }
  | { kind: "user_not_needed" };

export type Transition = {
  /** Null: do not track this thread at all (no row is written). */
  next: { state: ReplyState; closedReason: ClosedReason | null; since: Date; reason: string | null; urgency: Urgency | null; clearSnooze: boolean } | null;
};

/**
 * The whole state machine.
 *   inbound, reply expected      -> needs_reply
 *   outbound                     -> waiting (or closed when it ends the conversation); clears needs_reply
 *   inbound on a waiting thread  -> waiting is cleared first, then judged like any inbound
 */
export function transition(current: TrackerSnapshot | null, event: ReplyEvent): Transition {
  const keepSince = (state: ReplyState, at: Date) => (current && current.state === state ? current.since : at);
  switch (event.kind) {
    case "outbound":
      if (event.closes) {
        if (!current) return { next: null };
        return { next: { state: "closed", closedReason: "conversation_closed", since: event.at, reason: "You closed the conversation", urgency: null, clearSnooze: true } };
      }
      return { next: { state: "waiting", closedReason: null, since: keepSince("waiting", event.at), reason: "You wrote last", urgency: null, clearSnooze: current?.state !== "waiting" } };

    case "inbound_skipped":
      if (!current) return { next: null };
      // An out-of-office note is not an answer: keep waiting, with the original start time.
      if (current.state === "waiting" && event.autoReply) return { next: null };
      // Any other automated message answers nothing the user was asked, but it does end a wait.
      if (current.state === "waiting") return { next: { state: "closed", closedReason: "answered", since: event.at, reason: event.reason, urgency: null, clearSnooze: true } };
      if (current.state === "unclassified") return { next: { state: "closed", closedReason: "no_reply_expected", since: event.at, reason: event.reason, urgency: null, clearSnooze: true } };
      return { next: null };

    case "inbound_judged":
      if (event.verdict.expectsReply) {
        return { next: { state: "needs_reply", closedReason: null, since: keepSince("needs_reply", event.at), reason: event.verdict.reason, urgency: event.verdict.urgency, clearSnooze: true } };
      }
      if (!current) return { next: null };
      return {
        next: {
          state: "closed", closedReason: current.state === "waiting" ? "answered" : "no_reply_expected",
          since: event.at, reason: event.verdict.reason, urgency: null, clearSnooze: true,
        },
      };

    case "inbound_unjudged":
      // Something already owed stays owed; otherwise remember the thread for a retry.
      if (current?.state === "needs_reply") return { next: { ...current, reason: null, urgency: null, clearSnooze: true } };
      return { next: { state: "unclassified", closedReason: null, since: keepSince("unclassified", event.at), reason: null, urgency: null, clearSnooze: true } };

    case "user_done":
    case "user_not_needed":
      if (!current || current.state === "closed") return { next: null };
      return { next: { state: "closed", closedReason: event.kind === "user_done" ? "done" : "not_needed", since: current.since, reason: null, urgency: null, clearSnooze: true } };
  }
}

/** Whole days since `since`. */
export function daysWaiting(since: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - since.getTime()) / 86_400_000));
}

export function isOverdue(since: Date, now: Date, overdueDays: number): boolean {
  return now.getTime() - since.getTime() >= overdueDays * 86_400_000;
}

export function isSnoozed(snoozedUntil: Date | null, now: Date): boolean {
  return snoozedUntil !== null && snoozedUntil.getTime() > now.getTime();
}
