/** Has the user touched a draft the app wrote? When in doubt the answer is yes, because an untouched one may be deleted. */

/** Mail providers change line endings and trailing spaces. Nothing else is ignored. */
const body = (text: string) => text.replace(/\r\n?/g, "\n").replace(/[ \t\u00a0]+$/gm, "").replace(/\n+$/, "").normalize("NFC");
const subject = (text: string) => text.replace(/^(\s*re:\s*)+/i, "").trim();
const addresses = (list: string[]) => [...new Set(list.map((address) => address.trim().toLowerCase()).filter(Boolean))].sort().join(",");

export type DraftText = { to: string[]; cc: string[]; subject: string; body: string };

/** What is different, in plain words, or null when the draft is exactly as the app wrote it. */
export function draftEdits(written: DraftText, now: DraftText): string | null {
  if (body(written.body) !== body(now.body)) return "The text is no longer what the app wrote";
  if (addresses(written.to) !== addresses(now.to) || addresses(written.cc) !== addresses(now.cc)) return "It goes to someone else than when the app wrote it";
  if (subject(written.subject) !== subject(now.subject)) return "The subject is no longer what the app wrote";
  return null;
}
