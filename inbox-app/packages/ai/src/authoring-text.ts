/** Telling the user's own words from pasted text, and putting text into a prompt safely. */

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
const BARE_DOMAIN = /(?<![a-z0-9._%+-])@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
const QUOTE_START = /^\s*(-{2,}\s*(original|forwarded) message|begin forwarded message|on .{4,120} wrote:\s*$|(from|subject|to|date|sent|cc|reply-to):\s)/i;

/**
 * Separate what the user wrote from what they pasted. Pasted email text is
 * third-party content: it is shown to the model as data and never counts as the
 * user's own words when an address or a trust level is checked.
 * Quoted: lines starting with ">", fenced blocks (``` or """), and everything
 * from an email header line or a "forwarded message" marker to the end.
 */
export function splitQuoted(text: string): { own: string; quoted: string } {
  const own: string[] = [];
  const quoted: string[] = [];
  let fence: string | null = null;
  let rest = false;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const trimmed = line.trim();
    if (rest) quoted.push(line);
    else if (fence) {
      if (trimmed.startsWith(fence)) fence = null;
      else quoted.push(line);
    } else if (trimmed.startsWith("```") || trimmed.startsWith('"""')) {
      fence = trimmed.slice(0, 3);
      const inline = trimmed.slice(3);
      if (inline.endsWith(fence) && inline.length >= 3) {
        quoted.push(inline.slice(0, -3));
        fence = null;
      } else if (inline) quoted.push(inline);
    } else if (trimmed.startsWith(">")) quoted.push(trimmed.replace(/^>+\s?/, ""));
    else if (QUOTE_START.test(line)) {
      rest = true;
      quoted.push(line);
    } else own.push(line);
  }
  return { own: own.join("\n").trim(), quoted: quoted.join("\n").trim() };
}

/** Addresses and standalone "@domain" patterns that appear in a text, lower-cased. */
export function addressesIn(text: string): Set<string> {
  const found = new Set<string>();
  for (const match of text.matchAll(EMAIL)) found.add(match[0].toLowerCase().replace(/\.+$/, ""));
  for (const match of text.matchAll(BARE_DOMAIN)) found.add(match[0].toLowerCase().replace(/\.+$/, ""));
  return found;
}

const AUTO_SEND =
  /\b(automatic(ally)?|auto[- ]?(send|reply|forward|respond|email)\w*|without (asking|approval|my approval|review|checking|me)|no approval|(don'?t|do not|no need to) (ask|check)|on its own|by itself|straight ?away|right away|immediately|instantly)\b/i;

/** True only when the user's own words ask for mail to go out without a review step. */
export const asksForAutomaticSending = (ownText: string): boolean => AUTO_SEND.test(ownText);

export const clean = (text: string) => text.replaceAll("<<<", "«").replaceAll(">>>", "»");

/** A delimited block for the prompt. The delimiters cannot be forged from inside the text. */
export function block(tag: string, note: string, text: string, maxChars = 4000): string {
  return `<<<${tag} (${note})\n${clean(text).slice(0, maxChars)}\n${tag}>>>`;
}
