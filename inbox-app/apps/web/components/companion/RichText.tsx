import type { ReactNode } from "react";

/**
 * The little formatting a model uses: paragraphs, lists and **bold**. Links are
 * left as plain text on purpose: an address that came out of somebody's email
 * should not become something to click in our own voice, and pictures never load.
 */
const inline = (text: string): ReactNode[] =>
  text.replace(/!?\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_all, label: string, url: string) => (!label || label === url ? url : `${label} (${url})`)).split(/(\*\*[^*]+\*\*)/).map((part, index) => (/^\*\*.+\*\*$/.test(part) ? <strong key={index}>{part.slice(2, -2)}</strong> : part));

export function RichText({ text }: { text: string }) {
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const item = /^(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
    const last = blocks.at(-1);
    if (!line) blocks.push({ list: false, lines: [] });
    else if (item) last?.list ? last.lines.push(item[1]!) : blocks.push({ list: true, lines: [item[1]!] });
    else if (last && !last.list && last.lines.length) last.lines.push(line.replace(/^#+\s+/, ""));
    else blocks.push({ list: false, lines: [line.replace(/^#+\s+/, "")] });
  }
  return <>{blocks.filter((block) => block.lines.length).map((block, index) => (block.list ? <ul key={index}>{block.lines.map((line, n) => <li key={n}>{inline(line)}</li>)}</ul> : <p key={index}>{inline(block.lines.join(" "))}</p>))}</>;
}
