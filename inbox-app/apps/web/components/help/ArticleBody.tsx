import Link from "next/link";
import type { ReactNode } from "react";
import { isSitePath } from "@/lib/auth/policy";
import { parseBody, type Inline } from "@/lib/site/markup";

function inline(content: Inline[]): ReactNode[] {
  return content.map((part, index) => {
    if (part.kind === "strong") return <strong key={index}>{part.text}</strong>;
    if (part.kind === "link") {
      // Into the app: a full page load, because the frame changes.
      return isSitePath(part.href.split(/[?#]/)[0]!) ? <Link key={index} href={part.href}>{part.text}</Link> : <a key={index} href={part.href}>{part.text}</a>;
    }
    return part.text;
  });
}

export function ArticleBody({ body }: { body: string }) {
  return parseBody(body).map((block, index) => {
    if (block.kind === "heading") return <h2 key={index} id={block.id}>{block.text}</h2>;
    if (block.kind === "paragraph") return <p key={index}>{inline(block.content)}</p>;
    const items = block.items.map((item, at) => <li key={at}>{inline(item)}</li>);
    return block.ordered ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>;
  });
}
