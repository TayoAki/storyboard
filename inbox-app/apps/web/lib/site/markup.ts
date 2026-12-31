/**
 * The few marks help articles use, turned into plain data. Pure, so the tests
 * can walk every article. Only addresses on this site are allowed as links.
 */
export type Inline = { kind: "text"; text: string } | { kind: "strong"; text: string } | { kind: "link"; text: string; href: string };
export type Block = { kind: "heading"; text: string; id: string } | { kind: "paragraph"; content: Inline[] } | { kind: "list"; ordered: boolean; items: Inline[][] };

export const headingId = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let rest = 0;
  for (const match of text.matchAll(/\*\*([^*]+)\*\*|\[([^\]]+)\]\((\/[^)\s]*)\)/g)) {
    if (match.index > rest) out.push({ kind: "text", text: text.slice(rest, match.index) });
    out.push(match[1] !== undefined ? { kind: "strong", text: match[1] } : { kind: "link", text: match[2]!, href: match[3]! });
    rest = match.index + match[0].length;
  }
  if (rest < text.length) out.push({ kind: "text", text: text.slice(rest) });
  return out;
}

export function parseBody(body: string): Block[] {
  return body.trim().split(/\n\s*\n/).map((part): Block => {
    const lines = part.split("\n").map((line) => line.trim()).filter(Boolean);
    const first = lines[0] ?? "";
    if (first.startsWith("## ")) return { kind: "heading", text: first.slice(3), id: headingId(first.slice(3)) };
    if (lines.every((line) => line.startsWith("- "))) return { kind: "list", ordered: false, items: lines.map((line) => parseInline(line.slice(2))) };
    if (lines.every((line) => /^\d+\. /.test(line))) return { kind: "list", ordered: true, items: lines.map((line) => parseInline(line.replace(/^\d+\. /, ""))) };
    return { kind: "paragraph", content: parseInline(lines.join(" ")) };
  });
}

/** The words of an article without its marks, for search. */
export const plainText = (body: string) => body.replace(/^## /gm, "").replace(/\*\*/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim();
