/** What a writer leaves for later: "[Your Name]", "[insert date]", "<your company>", "{{first_name}}". Ordinary brackets, such as "[1]" or "[Ticket 42]", are not. */
const LEFTOVER = /\{\{[^{}\n]{1,60}\}\}|\[(?:your|my|insert|add|enter|fill in|recipient|sender|company|name|first name|last name|date|time|phone|title|position|signature)\b[^\]\n]{0,40}\]|<(?:your|insert|enter)\b[^>\n]{0,40}>/i;

/** The first gap left in a text that somebody still had to fill in, or null. */
export const leftoverIn = (text: string): string | null => text.match(LEFTOVER)?.[0] ?? null;

/** A text written by the AI without the lines that are nothing but such a gap (a "[Your Name]" under the sign-off). */
export const withoutLeftoverLines = (text: string): string =>
  text.split("\n").filter((line) => !line.trim() || line.replace(LEFTOVER, "").trim() !== "" || !LEFTOVER.test(line)).join("\n").trim();
