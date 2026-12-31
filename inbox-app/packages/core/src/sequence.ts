import { addDays, localDay, nextAllowedDay, weekdayOf, zonedTimeToUtc } from "./digest";
import { isAutoReply } from "./headers";
import { isValidEmail, renderLeadTemplate } from "./lead";
import { quietUntil, type QuietHours } from "./notify-plan";
import { senderDomain } from "./unsubscribe";
import type { Message, Rule } from "./types";

/**
 * Follow-up sequences: every decision about whether a step may go out. Pure,
 * so each rule can be tested by itself. The worker gathers the facts inside
 * the transaction that claims the send (packages/db/src/sequence-run.ts).
 */

export const SEQUENCE_LIMITS = { name: 80, steps: 10, subject: 200, body: 5000, closing: 300, waitHours: 2160, perAccount: 50, enrollAtOnce: 200 } as const;
export const DEFAULT_CLOSING_LINE = "If you would rather not hear from me, just reply “stop” and I will not write again.";
const HOUR = 3_600_000;
export const DAY_MS = 24 * HOUR;

export type StepInput = { id?: string; waitHours: number; mode: "draft" | "send"; subject: string; body: string };

// ---- writing ----------------------------------------------------------------

export const STEP_PLACEHOLDERS = [{ token: "{{first_name}}", means: "Their first name, or “there”" }, { token: "{{name}}", means: "Their full name, or “there”" }, { token: "{{company}}", means: "Their company, or “your company”" }] as const;
const KNOWN = new Set(["first_name", "name", "company"]);

/** Everything wrong with a sequence's steps, by field ("steps.0.body"). */
export function stepProblems(steps: StepInput[]): Record<string, string> {
  const problems: Record<string, string> = {};
  if (steps.length === 0) problems.steps = "Add at least one step.";
  if (steps.length > SEQUENCE_LIMITS.steps) problems.steps = `A sequence can have up to ${SEQUENCE_LIMITS.steps} steps.`;
  steps.forEach((step, i) => {
    const at = `steps.${i}`;
    if (!step.body.trim()) problems[`${at}.body`] = "Write the email.";
    else if (step.body.length > SEQUENCE_LIMITS.body) problems[`${at}.body`] = `Keep it under ${SEQUENCE_LIMITS.body} characters.`;
    if (i === 0 && !step.subject.trim()) problems[`${at}.subject`] = "The first email needs a subject.";
    if (step.subject.length > SEQUENCE_LIMITS.subject || /[\r\n]/.test(step.subject)) problems[`${at}.subject`] = `One line of up to ${SEQUENCE_LIMITS.subject} characters.`;
    if (!Number.isInteger(step.waitHours) || step.waitHours < 0 || step.waitHours > SEQUENCE_LIMITS.waitHours) problems[`${at}.wait`] = "Choose a wait of up to 90 days.";
    else if (i > 0 && step.waitHours < 24) problems[`${at}.wait`] = "Leave at least a day between two emails.";
    for (const field of ["subject", "body"] as const) {
      const unknown = [...step[field].matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map((match) => match[1]!).filter((name) => !KNOWN.has(name));
      if (unknown.length) problems[`${at}.${field}`] ??= `“{{${unknown[0]!.slice(0, 40)}}}” is not something the app can fill in.`;
      else if (/\{\{|\}\}/.test(step[field].replace(/\{\{\s*\w+\s*\}\}/g, ""))) problems[`${at}.${field}`] ??= "There is a loose {{ or }} in the text.";
    }
  });
  return problems;
}

export type StepPerson = { email: string; name?: string | null; company?: string | null };
/** The email as it would go out. Names and companies come from other people, so they are cleaned as the lead rule cleans them. */
export function renderStep(step: Pick<StepInput, "subject" | "body">, person: StepPerson, context: { closingLine?: string | null; threadSubject?: string | null } = {}): { subject: string; body: string; continues: boolean } {
  const lead = { email: person.email, name: person.name ?? undefined, company: person.company ?? undefined, extractedBy: "parser" as const };
  const filled = renderLeadTemplate({ subject: step.subject, body: step.body }, lead);
  const continues = !step.subject.trim() && Boolean(context.threadSubject);
  const subject = continues ? `Re: ${context.threadSubject!.replace(/^(\s*re:\s*)+/i, "")}` : filled.subject.trim() || "Following up";
  const closing = context.closingLine?.trim();
  return { subject: subject.slice(0, 300), body: closing ? `${filled.body.trimEnd()}\n\n${closing}` : filled.body, continues };
}

// ---- reading answers --------------------------------------------------------

const OPT_OUT = [
  /\bunsubscribe (me|us|my (e-?mail|address|name)|this (e-?mail|address))\b/i,
  /\bremove (me|us|my (e-?mail|address|name)|this (e-?mail|address)) from\b/i,
  /\b(stop|quit|cease) (all )?(e-?mailing|contacting|writing( to)?|messaging|sending|spamming)\b/i,
  /\b(do not|don'?t|dont|never) (ever )?((e-?mail|contact|write( to)?|message|reach out to) (me|us|this address|any ?more|again)|send (me |us )?(any ?more|anything|any (other|further)|(e-?mails|messages)))\b/i,
  /\bno (more|further) (e-?mails?|messages?|contact|follow-?ups?)\b/i,
  /\b(leave (me|us) alone|opt(ing)? ?(me |us )?out|take (me|us) off|off (of )?your (mailing )?list)\b/i,
  /\b(bitte|nicht mehr) (abmelden|austragen|kontaktieren|anschreiben)\b|\bkeine (weiteren )?(e-?mails?|mails)\b/i,
  /\b(d[ée]sabonne[rz]?|d[ée]sinscri(re|vez))\b|\bne (me|nous) (contactez|écrivez) plus\b/i,
  /\b(darme|denme|dar) de baja\b|\bno (me|nos) (escriban?|contacten?)( más)?\b/i,
];

/** True when somebody asks not to be written to. `text` is what they wrote themselves, without the quoted email below it. */
export function asksToStop(text: string): boolean {
  const own = text.replace(/[\u2018\u2019]/g, "'").trim().slice(0, 4000);
  // "Stop" or "unsubscribe" alone, as the closing line suggests; also with a name or a thank-you under it.
  const first = own.split(/\r?\n/).map((line) => line.replace(/["'“”.!,\s]+/g, " ").trim().toLowerCase()).find(Boolean) ?? "";
  if (/^(please )?(stop|unsubscribe|remove|opt out|abmelden|baja|stop please|unsubscribe please)( thanks| thank you)?$/.test(first)) return true;
  return OPT_OUT.some((pattern) => pattern.test(own));
}

const BOUNCE_SENDER = /^(mailer-daemon|postmaster|mail-daemon|bounces?)([-_.+].*)?$/i;
const BOUNCE_SUBJECT = /(undeliver|delivery (status notification|failure|has failed|incomplete)|returned (mail|to sender)|mail delivery failed|could not be delivered|failure notice|nicht zustellbar|non remis)/i;
const DELAYED = /\b(delayed|will (keep|retry|be retried|continue)|still being retried|temporary (failure|problem)|(status|error|code):? ?4\.\d+\.\d+)\b/i;
const PERMANENT = /\b5\.\d{1,3}\.\d{1,3}\b|\b55[0-4]\b|(does not|doesn't) exist|(user|recipient|address|mailbox|account) (is )?(unknown|not found|unavailable|disabled|rejected)|no such (user|address|mailbox)|(wasn't|was not|could ?n[o']t be|not) delivered|undeliverable|permanent/i;

/** A returned email: which addresses it is about and whether trying again could help. Null for anything else. */
export function readBounce(message: Pick<Message, "from" | "subject" | "bodyText" | "headers">): { permanent: boolean; addresses: string[] } | null {
  const local = message.from.email.split("@")[0] ?? "";
  if (!BOUNCE_SENDER.test(local) || !(BOUNCE_SUBJECT.test(message.subject) || isAutoReply(message) || PERMANENT.test(message.bodyText))) return null;
  const own = message.from.email.toLowerCase();
  const addresses = [...new Set((message.bodyText.slice(0, 20_000).match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) ?? []).map((address) => address.toLowerCase()))].filter((address) => address !== own).slice(0, 50);
  const text = `${message.subject}\n${message.bodyText.slice(0, 20_000)}`;
  return { permanent: PERMANENT.test(text) && !(DELAYED.test(text) && !/\b5\.\d{1,3}\.\d{1,3}\b/.test(text)), addresses };
}

// ---- the do-not-contact list ------------------------------------------------

/** "Dana@Acme.test" → an address; "acme.test" or "@acme.test" → a domain. Null for anything else. */
export function readDoNotContact(entry: string): { kind: "address" | "domain"; value: string } | null {
  const value = entry.trim().toLowerCase().replace(/^@/, "");
  if (value.includes("@")) return isValidEmail(value) ? { kind: "address", value } : null;
  return value.length <= 253 && /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(value) ? { kind: "domain", value } : null;
}

/** Every entry that would cover an address: itself (also without a "+tag"), its domain and the domains above that. */
export function doNotContactKeys(email: string): string[] {
  const address = email.trim().toLowerCase();
  const domain = senderDomain(address);
  const plain = address.replace(/\+[^@]*@/, "@");
  const parts = domain.split(".");
  return [...new Set([address, plain, ...parts.slice(0, -1).map((_, i) => parts.slice(i).join("."))])];
}

// ---- when -------------------------------------------------------------------

export type SendWindow = { days: readonly number[]; from: string; until: string; quiet: QuietHours; timezone: string };

/** `now` when a step may go out at this moment, otherwise the next moment it may: inside the hours and days chosen, and outside quiet hours. */
export function nextSendTime(now: Date, window: SendWindow): Date {
  let at = now;
  // Each turn moves past one closed stretch. Hours that never open (quiet hours over the whole window) end at the limit.
  for (let turn = 0; turn < 24; turn++) {
    const day = localDay(at, window.timezone);
    const opens = zonedTimeToUtc(day, window.from, window.timezone);
    const closes = zonedTimeToUtc(day, window.until, window.timezone);
    if (!window.days.includes(weekdayOf(day)) || at >= closes) {
      at = zonedTimeToUtc(nextAllowedDay(addDays(day, 1), window.days), window.from, window.timezone);
      continue;
    }
    if (at < opens) at = opens;
    const quiet = quietUntil(at, window.quiet, window.timezone);
    if (!quiet) return at;
    at = quiet;
  }
  return new Date(now.getTime() + DAY_MS);
}

/** Can the window ever open? False when quiet hours cover all of it. */
export function windowOpens(window: SendWindow): boolean {
  if (window.days.length === 0 || window.from >= window.until) return false;
  if (!window.quiet.on || window.quiet.start === window.quiet.end) return true;
  const { start, end } = window.quiet;
  return start < end ? window.from < start || window.until > end : Math.max(...[end, window.from].map((t) => Number(t.replace(":", "")))) < Math.min(...[start, window.until].map((t) => Number(t.replace(":", ""))));
}

// ---- may it be sent ---------------------------------------------------------

export type StepFacts = {
  sequence: { autoSend: boolean; dailyCap: number };
  step: { mode: "draft" | "send" };
  email: string;
  lead: { trusted: boolean; trustedEmail: string | null } | null;
  /** The lead rule that brought the lead in, as it is now. */
  rule: Pick<Rule, "enabled" | "kind" | "trustLevel" | "leadSource"> | null;
  /** Sent by this sequence, and by every sequence and lead rule of the mailbox together, in the last 24 hours. */
  sentBySequence: number;
  sentByAll: number;
};
export type StepVerdict = { mode: "send"; reason: string } | { mode: "draft"; reason: string } | { mode: "later"; reason: string };

/**
 * Send, or only make a draft? The same conditions as the lead rule's own email
 * (packages/core/src/policy.ts, send_lead_email): the user switched automatic
 * sending on, the lead came from a trusted source whose sender was verified,
 * the text is the user's own, and the daily cap has room.
 */
export function decideStep(facts: StepFacts): StepVerdict {
  const draft = (reason: string): StepVerdict => ({ mode: "draft", reason });
  const { lead, rule } = facts;
  if (facts.step.mode !== "send") return draft("This step only makes a draft");
  if (!facts.sequence.autoSend) return draft("This sequence is not allowed to send by itself");
  if (!lead) return draft("They are not in the sequence as a lead");
  if (!lead.trusted) return draft("The lead did not come from a trusted form tool");
  if (!lead.trustedEmail || lead.trustedEmail.toLowerCase() !== facts.email.toLowerCase()) return draft("The address is not the one the form tool reported");
  if (!rule || rule.kind !== "lead_source" || !rule.leadSource) return draft("The lead rule that brought them in is gone");
  if (!rule.enabled) return draft("The lead rule that brought them in is switched off");
  if (rule.trustLevel !== "auto_all") return draft("The lead rule that brought them in may not send by itself any more");
  if (rule.leadSource.dailyCap < 1) return draft("The lead rule’s daily limit is zero");
  if (facts.sentBySequence >= facts.sequence.dailyCap) return { mode: "later", reason: `This sequence has sent ${facts.sequence.dailyCap} emails in 24 hours, its limit` };
  if (facts.sentByAll >= rule.leadSource.dailyCap) return { mode: "later", reason: `The lead rule’s limit of ${rule.leadSource.dailyCap} emails a day is reached` };
  return { mode: "send", reason: "Trusted lead, your own text, under the daily limit" };
}

/** "3 days", "1 day and 4 hours", "at once". */
export function describeWait(hours: number): string {
  if (hours <= 0) return "at once";
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return [days && `${days} day${days === 1 ? "" : "s"}`, rest && `${rest} hour${rest === 1 ? "" : "s"}`].filter(Boolean).join(" and ");
}
