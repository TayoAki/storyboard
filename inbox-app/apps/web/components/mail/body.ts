/**
 * Turning an email's text into what the reader shows. Email text is
 * untrusted: nothing here produces HTML. The text is cut into plain pieces
 * and links; the screen prints the pieces as text and makes a link only from
 * a plain http or https address, shown exactly as written.
 */

export type Segment =
  | { type: "text"; text: string }
  /** `href` is the parsed address; `text` is what was written; `host` is where it really goes. */
  | { type: "link"; text: string; href: string; host: string; showHost: boolean }
  /** An address that hides where it goes. Shown as text with a warning, never clickable. */
  | { type: "unsafe"; text: string; host: string; reason: string };

const URL_PATTERN = /https?:\/\/[^\s<>"'`[\]\u0000-\u001f\u007f\u00a0\u200b-\u200f\u2028-\u202f\u2060\ufeff]+/gi;
const TRAILING = /[.,;:!?'"»”’…]+$/;
const MAX_URL = 2000;

/** Cuts trailing punctuation, and a closing bracket that was never opened inside the address. */
function trimUrl(raw: string): string {
  let url = raw;
  for (;;) {
    const before = url;
    url = url.replace(TRAILING, "");
    for (const [open, close] of [["(", ")"], ["[", "]"], ["{", "}"]] as const) {
      if (url.endsWith(close) && url.split(close).length > url.split(open).length) url = url.slice(0, -1);
    }
    if (url === before) return url;
  }
}

/** Decides what one written address becomes. Null means "leave it as plain text". */
export function classifyUrl(written: string): Extract<Segment, { type: "link" | "unsafe" }> | null {
  if (written.length > MAX_URL) return null;
  let url: URL;
  try {
    url = new URL(written);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname) return null;
  if (url.username || url.password) return { type: "unsafe", text: written, host: url.hostname, reason: "This address is written to look like another site. It really goes to" };
  // The name as written, to compare with the name the browser would use.
  const writtenHost = written.replace(/^https?:\/\//i, "").split(/[/?#]/)[0]!.replace(/:\d+$/, "").toLowerCase();
  const disguised = writtenHost !== url.hostname || /(^|\.)xn--/.test(url.hostname) || /[^\x21-\x7e]/.test(writtenHost);
  return { type: "link", text: written, href: url.href, host: url.hostname, showHost: disguised || written.length > 90 };
}

/** Splits text into plain pieces and http(s) links. Everything else, markup and script addresses included, stays text. */
export function linkify(text: string): Segment[] {
  const segments: Segment[] = [];
  let last = 0;
  const push = (piece: string) => {
    if (!piece) return;
    const previous = segments[segments.length - 1];
    if (previous?.type === "text") previous.text += piece;
    else segments.push({ type: "text", text: piece });
  };
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index;
    // An address glued to a word ("xhttps://…") or inside another scheme is not a link.
    if (start > 0 && /[A-Za-z0-9+.\-:]/.test(text[start - 1]!)) continue;
    const written = trimUrl(match[0]);
    const found = classifyUrl(written);
    if (!found) continue;
    push(text.slice(last, start));
    segments.push(found);
    last = start + written.length;
  }
  push(text.slice(last));
  return segments;
}

const WROTE = /^(On\b.{4,200}\bwrote:|.{0,120}\bwrote:)\s*$/i;
const DIVIDER = /^\s*(-{2,}\s*(Original|Forwarded) message\s*-{2,}|_{10,}|Begin forwarded message:)\s*$/i;
const HEADER_BLOCK = /^(From|Sent|Date|To|Subject):\s/i;

/**
 * Finds the quoted earlier mail at the end of a message, so the reader can
 * fold it away. `quoted` is null when there is none. When the whole message
 * is a quote (nothing was written above it), nothing is folded.
 */
export function splitQuoted(body: string): { visible: string; quoted: string | null } {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const isQuote = (line: string) => /^\s*>/.test(line);
  let cut = -1;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const next = lines.slice(index + 1).find((later) => later.trim() !== "");
    if (DIVIDER.test(line)) cut = index;
    // "On Monday, Dana wrote:" counts only when a quote follows it.
    else if (WROTE.test(line) && next !== undefined && (isQuote(next) || HEADER_BLOCK.test(next))) cut = index;
    // The same line wrapped onto two by a mail program.
    else if (/^On\b/i.test(line) && !/wrote:\s*$/i.test(line) && /\bwrote:\s*$/i.test(lines[index + 1] ?? "") && lines.slice(index + 2).some(isQuote)) cut = index;
    // A header block ("From: … Sent: … Subject: …") as some programs quote.
    else if (/^From:\s/i.test(line) && lines.slice(index + 1, index + 5).filter((later) => HEADER_BLOCK.test(later)).length >= 2) cut = index;
    // A run of "> " lines that lasts to the end.
    else if (isQuote(line) && lines.slice(index).every((later) => isQuote(later) || later.trim() === "")) cut = index;
    if (cut !== -1) break;
  }
  if (cut === -1) return { visible: body, quoted: null };
  const visible = lines.slice(0, cut).join("\n").replace(/\s+$/, "");
  const quoted = lines.slice(cut).join("\n").replace(/\s+$/, "");
  if (!visible.trim() || !quoted.trim()) return { visible: body, quoted: null };
  return { visible, quoted };
}
