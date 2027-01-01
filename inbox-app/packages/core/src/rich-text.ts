/**
 * The formatting a person can give an email they write: bold, italic, links
 * and lists. It is kept inside the text itself, as light marks (**bold**,
 * *italic*, [words](https://…), "- item", "1. item"), so drafts, checks and
 * everything that reads plain text keep working. Anything else stays the
 * characters it is.
 */
export type RichInline = { kind: "text" | "bold" | "italic"; text: string } | { kind: "link"; text: string; href: string };
export type RichBlock = { kind: "line"; inline: RichInline[] } | { kind: "list"; ordered: boolean; items: RichInline[][] };

// A mark opens at the start of a word and closes at the end of one, so "5 * 3 * 2" and "a**b" are left alone.
const MARK = /\*\*(?=\S)([^*\n]*[^*\s])\*\*|(?<![\w*])\*(?=[^\s*])([^*\n]*[^\s*])\*(?![\w*])|\[([^\][\n]+)\]\(((?:https?:\/\/|mailto:)[^\s()]+)\)/g;
const ITEM = /^(?:([-•])|(\d{1,3})[.)])\s+(\S.*)$/;

export function richInline(line: string): RichInline[] {
  const parts: RichInline[] = [];
  let at = 0;
  for (const match of line.matchAll(MARK)) {
    if (match.index > at) parts.push({ kind: "text", text: line.slice(at, match.index) });
    if (match[1] !== undefined) parts.push({ kind: "bold", text: match[1] });
    else if (match[2] !== undefined) parts.push({ kind: "italic", text: match[2] });
    else parts.push({ kind: "link", text: match[3]!, href: match[4]! });
    at = match.index + match[0].length;
  }
  if (at < line.length) parts.push({ kind: "text", text: line.slice(at) });
  return parts;
}

/** A line as it reads, without the marks. */
export const withoutMarks = (line: string): string => richInline(line).map((part) => part.text).join("");

/** One block for each line, and one for each run of list items. */
export function richBlocks(text: string): RichBlock[] {
  const blocks: RichBlock[] = [];
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const item = ITEM.exec(line);
    const last = blocks.at(-1);
    if (!item) blocks.push({ kind: "line", inline: richInline(line) });
    else if (last?.kind === "list" && last.ordered === !!item[2]) last.items.push(richInline(item[3]!));
    else blocks.push({ kind: "list", ordered: !!item[2], items: [richInline(item[3]!)] });
  }
  return blocks;
}

/** Whether the person used bold, italic or a link. A list alone reads just as well as plain text. */
export const hasRichMarks = (text: string): boolean => text.split("\n").some((line) => richInline(line).some((part) => part.kind !== "text"));

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const TAG = { bold: "strong", italic: "em" } as const;
const inlineHtml = (parts: RichInline[]) => parts.map((part) => (part.kind === "text" ? escape(part.text) : part.kind === "link" ? `<a href="${escape(part.href)}">${escape(part.text)}</a>` : `<${TAG[part.kind]}>${escape(part.text)}</${TAG[part.kind]}>`)).join("");

/** The same text as HTML. Everything in it is escaped; only the tags written here are ever in the result. */
export function richHtml(text: string): string {
  return richBlocks(text).map((block) => {
    if (block.kind === "line") return `<div>${inlineHtml(block.inline) || "<br>"}</div>`;
    const tag = block.ordered ? "ol" : "ul";
    return `<${tag}>${block.items.map((item) => `<li>${inlineHtml(item)}</li>`).join("")}</${tag}>`;
  }).join("");
}

const MARKER = '<div dir="auto" class="rich-draft">';
/** What a mail service is given when there is formatting in the text. */
export const richEmailHtml = (text: string): string => `${MARKER}${richHtml(text)}</div>`;
/** Back to the text with its marks, for a draft written with `richEmailHtml`. Null for any other HTML. */
export function richFromEmailHtml(html: string): string | null {
  const body = html.trim();
  if (!body.startsWith(MARKER) || !body.endsWith("</div>")) return null;
  const text = body.slice(MARKER.length, -"</div>".length)
    .replace(/<(ol|ul)>(.*?)<\/\1>/gs, (_all, tag: string, items: string) => { let n = 0; return items.replace(/<li>(.*?)<\/li>/gs, (_item, line: string) => `${tag === "ol" ? `${++n}.` : "-"} ${line}\n`); })
    .replace(/<div>(.*?)<\/div>/gs, "$1\n").replace(/<br>/g, "")
    .replace(/<strong>(.*?)<\/strong>/gs, "**$1**").replace(/<em>(.*?)<\/em>/gs, "*$1*").replace(/<a href="([^"]*)">(.*?)<\/a>/gs, "[$2]($1)");
  if (/<[a-z/]/i.test(text)) return null;
  return text.replace(/\n$/, "").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
