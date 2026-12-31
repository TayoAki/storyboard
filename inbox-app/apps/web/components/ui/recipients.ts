/** Pure helpers for RecipientInput. No React, so they can be unit-tested. */

export type Recipient = { email: string; name?: string };

// Deliberately simple: one @, no spaces, a dot in the domain. The mail server has the final say.
const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:".]{2,}$/;

export function isEmail(value: string): boolean {
  const text = value.trim();
  return text.length <= 254 && EMAIL.test(text) && !text.includes("..");
}

/** One entry as typed or pasted: `ann@x.com`, `Ann Lee <ann@x.com>`, `"Lee, Ann" <ann@x.com>` or `<ann@x.com>`. */
export function parseRecipient(text: string): Recipient {
  const trimmed = text.trim();
  const angle = trimmed.match(/^(.*?)<([^<>]*)>\s*$/);
  if (!angle) return { email: trimmed.replace(/^mailto:/i, "").toLowerCase() };
  const name = angle[1]!.trim().replace(/^"(.*)"$/, "$1").replace(/\\"/g, '"').trim();
  const email = angle[2]!.trim().toLowerCase();
  return name ? { email, name } : { email };
}

/**
 * Splits pasted text into entries. Separators are commas, semicolons and new
 * lines; a comma inside quotes or angle brackets does not split. Plain lists
 * separated only by spaces ("a@x.com b@y.com") are split too.
 */
export function splitRecipients(text: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  let angle = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (char === "<" && !quoted) angle = true;
    else if (char === ">" && !quoted) angle = false;
    if (!quoted && !angle && (char === "," || char === ";" || char === "\n" || char === "\r" || char === "\t")) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  parts.push(current);
  return parts
    .flatMap((part) => {
      const trimmed = part.trim();
      // "a@x.com b@y.com": every word is an address, so spaces were the separator.
      const words = trimmed.split(/\s+/);
      return words.length > 1 && words.every((word) => isEmail(word)) ? words : [trimmed];
    })
    .filter(Boolean);
}

export type AddResult = { recipients: Recipient[]; rejected: string[]; duplicates: number };

/**
 * Adds typed or pasted text to a list of recipients. Valid new addresses are
 * appended in order; addresses already present are counted, not repeated;
 * entries that are not addresses are returned in `rejected` so the user can fix them.
 */
export function addRecipients(existing: Recipient[], text: string, max = Infinity): AddResult {
  const recipients = [...existing];
  const seen = new Set(existing.map((entry) => entry.email.toLowerCase()));
  const rejected: string[] = [];
  let duplicates = 0;
  for (const part of splitRecipients(text)) {
    const parsed = parseRecipient(part);
    if (!isEmail(parsed.email)) rejected.push(part);
    else if (seen.has(parsed.email)) duplicates += 1;
    else if (recipients.length >= max) rejected.push(part);
    else {
      seen.add(parsed.email);
      recipients.push(parsed);
    }
  }
  return { recipients, rejected, duplicates };
}

/** `Ann Lee <ann@x.com>` or just the address. The inverse of parseRecipient. */
export function formatRecipient(recipient: Recipient): string {
  if (!recipient.name) return recipient.email;
  const name = /[,;<>"]/.test(recipient.name) ? `"${recipient.name.replace(/"/g, '\\"')}"` : recipient.name;
  return `${name} <${recipient.email}>`;
}
