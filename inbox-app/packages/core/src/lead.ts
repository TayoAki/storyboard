import type { Lead, Message } from "./types";

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

/**
 * Deterministic lead parser for form-tool notifications, which are usually
 * "Label: value" lines. Returns null when no usable address is found.
 */
export function parseLead(message: Message): Lead | null {
  const fields = new Map<string, string>();
  for (const line of message.bodyText.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z][A-Za-z _-]{0,30})\s*[:=]\s*(.+?)\s*$/);
    if (match) fields.set(match[1]!.trim().toLowerCase(), match[2]!);
  }

  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const value = fields.get(key);
      if (value) return value;
    }
    return undefined;
  };

  const labelled = pick("email", "e-mail", "email address", "contact email", "work email");
  const own = message.from.email.toLowerCase();
  const candidates = (labelled?.match(EMAIL) ?? message.bodyText.match(EMAIL) ?? [])
    .map((address) => address.toLowerCase())
    .filter((address) => address !== own && !message.to.map((t) => t.toLowerCase()).includes(address));

  const email = candidates[0];
  if (!email) return null;

  const first = pick("first name", "firstname");
  const last = pick("last name", "lastname", "surname");
  const name = pick("name", "full name", "your name") ?? ([first, last].filter(Boolean).join(" ") || undefined);

  return { email, name, company: pick("company", "organisation", "organization", "business"), extractedBy: "parser" };
}

export function isValidEmail(value: string): boolean {
  return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(value) && value.length <= 254;
}

/** True only if the address appears verbatim in the message, so a model cannot invent a recipient. */
export function addressAppearsInMessage(email: string, message: Message): boolean {
  return message.bodyText.toLowerCase().includes(email.toLowerCase());
}

const LABELLED = /^\s*[\p{L}][\p{L}\p{M} _/()'-]{0,40}\s*:\s*\S/u;
/** Reads like what a form tool sends: at least two "Label: value" lines. A receipt or a notice from the same tool is not a lead. */
export const looksLikeSubmission = (message: Pick<Message, "bodyText">): boolean => message.bodyText.split(/\r?\n/).filter((line) => LABELLED.test(line) && !/^\s*https?:/i.test(line)).length >= 2;

/**
 * May this address be taken as the lead? It has to be written in the email, or
 * a model could make one up. Someone who writes in directly often gives their
 * address only as the sender: that counts too, but only when the AI matched
 * the rule. For a trusted form tool the sender is the tool, not the lead.
 */
export function isUsableLead(email: string, message: Message, matchedByModel: boolean): boolean {
  if (!isValidEmail(email)) return false;
  if (email.toLowerCase() === message.from.email.toLowerCase()) return matchedByModel;
  return addressAppearsInMessage(email, message);
}

/**
 * Lead-supplied values go into an outgoing email, so treat them as hostile:
 * one line, no links, no markup, short.
 */
export function sanitizeTemplateValue(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  const cleaned = value
    .replace(/[\r\n\t]+/g, " ")
    .replace(/https?:\/\/\S+|www\.\S+/gi, "")
    .replace(/[<>{}[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return cleaned || fallback;
}

export function renderLeadTemplate(template: { subject: string; body: string }, lead: Lead) {
  const name = sanitizeTemplateValue(lead.name, "there");
  const values: Record<string, string> = {
    name,
    first_name: name === "there" ? "there" : name.split(" ")[0]!,
    company: sanitizeTemplateValue(lead.company, "your company"),
  };
  const fill = (text: string) => text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) => values[key] ?? "");
  return { subject: fill(template.subject), body: fill(template.body) };
}
