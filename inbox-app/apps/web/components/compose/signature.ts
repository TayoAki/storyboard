import { FORWARD_MARKER } from "./prefill";

/**
 * Signatures inside the text of an email. A signature stands after a line of
 * "-- " (two dashes and a space, the usual mark), below what the person wrote
 * and above the quoted original. Pure, so page and editor do the same.
 */
export const SIGNATURE_MARK = "-- ";
const ATTRIBUTION = /^On .{1,300} wrote:\s*$/;

/** Where the quoted original begins, as a line number. */
function originalAt(lines: string[]): number {
  const at = lines.findIndex((line) => line.trim() === FORWARD_MARKER || ATTRIBUTION.test(line));
  return at === -1 ? lines.length : at;
}

const ownLines = (lines: string[]) => {
  const original = originalAt(lines);
  const mark = lines.slice(0, original).lastIndexOf(SIGNATURE_MARK);
  return mark === -1 ? original : mark;
};
/** What the person wrote: above the signature and the quoted original. */
export const ownPart = (body: string): string => { const lines = body.split("\n"); return lines.slice(0, ownLines(lines)).join("\n").trim(); };
/** Another text in its place. The signature and the quoted original stay as they are. */
export function withOwnPart(body: string, text: string): string {
  const lines = body.split("\n");
  const rest = lines.slice(ownLines(lines)).join("\n");
  return rest ? `${text.trim()}\n\n${rest}` : text.trim();
}

/** The text with this signature in place of the one that is there. Null takes it out. */
export function withSignature(body: string, signature: string | null): string {
  const lines = body.split("\n");
  const original = originalAt(lines);
  const mark = lines.slice(0, original).lastIndexOf(SIGNATURE_MARK);
  const own = lines.slice(0, mark === -1 ? original : mark).join("\n").replace(/\n+$/, "");
  const rest = lines.slice(original).join("\n");
  // A new email starts with an empty line to write on.
  const parts = [own, ...(signature ? [`${SIGNATURE_MARK}\n${signature.replace(/\s+$/, "")}`] : []), ...(rest ? [rest] : [])];
  return parts.length === 1 ? own : `${own ? "" : "\n"}${parts.join("\n\n")}`;
}
