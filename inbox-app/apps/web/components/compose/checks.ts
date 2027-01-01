import { leftoverIn } from "@app/core";
import { domainOf, FORWARD_MARKER, uniqueAddresses, type ComposeMode } from "./prefill";

/**
 * The checks run before an email is sent. Pure: the composer runs them to
 * ask the person, and the send route runs them again on the saved draft, so
 * an email that trips one cannot leave without the matching acknowledgement.
 */

export type CheckCode = "no_recipients" | "too_long" | "empty_subject" | "empty_body" | "outside_thread" | "many_recipients" | "mentions_attachment" | "left_open";

export type PreSendCheck = {
  code: CheckCode;
  /** "block": cannot be sent like this. "confirm": the person must say "send anyway". */
  severity: "block" | "confirm";
  title: string;
  detail: string;
};

export type CheckInput = {
  mode: ComposeMode;
  to: string[];
  cc: string[];
  subject: string;
  body: string;
  /** For a reply: the domains already on the conversation (see `threadDomains`). Omit when the email starts a new conversation. */
  threadDomains?: string[];
  /** How many files are on the draft. */
  attachments?: number;
};

/** More recipients than this asks for a second look. */
export const MANY_RECIPIENTS = 10;
export const MAX_SUBJECT = 1000;
export const MAX_BODY = 200_000;

const ATTRIBUTION = /^On .{1,300} wrote:\s*$/;

/**
 * The part of the body the person wrote: everything above the quoted
 * original (the "On … wrote:" line of a reply, or the forwarded-message
 * marker) or their signature, without any line that is itself a quote.
 */
export function ownText(body: string): string {
  const own: string[] = [];
  for (const line of body.replace(/\r\n?/g, "\n").split("\n")) {
    // "-- " starts a signature: that is not something the person wrote in this email.
    if (line === "-- " || line.trim() === FORWARD_MARKER || ATTRIBUTION.test(line)) break;
    if (!line.startsWith(">")) own.push(line);
  }
  return own.join("\n").trim();
}

const ATTACHMENT_WORDS = /(?<![\p{L}])(attach(?:ed|ment|ments|ing|es)?|enclosed|enclosing|see the file|the file is here)(?![\p{L}])/iu;

/** The word that suggests a file was meant to come with the email, or null. */
export function attachmentWord(text: string): string | null {
  return text.match(ATTACHMENT_WORDS)?.[0] ?? null;
}

const list = (items: string[], max = 5) => (items.length <= max ? items.join(", ") : `${items.slice(0, max).join(", ")} and ${items.length - max} more`);

/** Every check this email trips, most serious first. An empty list means it can go as it is. */
export function preSendChecks(input: CheckInput): PreSendCheck[] {
  const checks: PreSendCheck[] = [];
  const to = uniqueAddresses(input.to);
  const cc = uniqueAddresses(input.cc, to);
  const everyone = [...to, ...cc];
  const written = input.mode === "forward" ? input.body.trim() : ownText(input.body);

  if (to.length === 0) checks.push({ code: "no_recipients", severity: "block", title: "There is nobody to send it to", detail: "Add at least one address under To." });
  if (input.subject.length > MAX_SUBJECT || input.body.length > MAX_BODY) {
    checks.push({ code: "too_long", severity: "block", title: "The email is too long", detail: input.subject.length > MAX_SUBJECT ? `The subject can be up to ${MAX_SUBJECT.toLocaleString("en")} characters.` : `The message can be up to ${MAX_BODY.toLocaleString("en")} characters.` });
  }
  if (!input.subject.trim()) checks.push({ code: "empty_subject", severity: "confirm", title: "There is no subject", detail: "An email without a subject is easy to miss." });
  if (!written) {
    checks.push({ code: "empty_body", severity: "confirm", title: "You have not written anything", detail: input.mode === "reply" || input.mode === "replyAll" ? "Only the quoted original would be sent." : "The message is empty." });
  }
  if (input.threadDomains && input.threadDomains.length > 0) {
    const known = new Set(input.threadDomains.map((domain) => domain.toLowerCase()));
    const outside = everyone.filter((address) => !known.has(domainOf(address) ?? ""));
    if (outside.length > 0) {
      checks.push({ code: "outside_thread", severity: "confirm", title: outside.length === 1 ? "One recipient is new to this conversation" : `${outside.length} recipients are new to this conversation`, detail: `${list(outside)} ${outside.length === 1 ? "is" : "are"} at an organisation that has not been part of it so far. They will see the quoted messages.` });
    }
  }
  if (everyone.length > MANY_RECIPIENTS) checks.push({ code: "many_recipients", severity: "confirm", title: `This goes to ${everyone.length} people`, detail: "Everyone on To and Cc sees every other address." });
  const word = attachmentWord(written) ?? attachmentWord(input.subject);
  if (word && !input.attachments) checks.push({ code: "mentions_attachment", severity: "confirm", title: "You mention an attachment, but there is none", detail: `You wrote “${word}”, and no file is attached.` });

  const gap = leftoverIn(written) ?? leftoverIn(input.subject);
  if (gap) checks.push({ code: "left_open", severity: "confirm", title: "Something is still to be filled in", detail: `The email says “${gap}”. Put the real words there, or take it out.` });

  return checks.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "block" ? -1 : 1));
}

/** The checks that still stand in the way: every blocker, and every "confirm" check the person has not acknowledged. */
export function unmetChecks(checks: PreSendCheck[], acknowledged: readonly string[]): PreSendCheck[] {
  return checks.filter((check) => check.severity === "block" || !acknowledged.includes(check.code));
}

/**
 * Which rules apply to an email, worked out from the email itself so the
 * composer and the server agree: on a conversation it is a reply; with the
 * forwarded-message marker it is a forward; otherwise it is a new email.
 */
export const checkMode = (threaded: boolean, body: string): ComposeMode => (threaded ? "reply" : body.includes(FORWARD_MARKER) ? "forward" : "new");

/** The longest a send can wait: the queue behind sending holds an email for at most a day. */
export const MAX_AHEAD_MS = 24 * 60 * 60 * 1000;

/** Why this local date-time ("YYYY-MM-DDTHH:mm") cannot be used for "Send later", or null. */
export function scheduleProblem(value: string, now = Date.now()): string | null {
  if (!value) return "Choose a date and a time.";
  const at = new Date(value).getTime();
  if (Number.isNaN(at)) return "Choose a date and a time.";
  if (at <= now + 30_000) return "Choose a time at least a minute from now.";
  if (at > now + MAX_AHEAD_MS) return "An email can wait at most 24 hours. Choose an earlier time.";
  return null;
}
