import { Fragment } from "react";
import { richBlocks, type RichInline } from "@app/core";

const LINK = { color: "var(--accent)", textDecoration: "underline" } as const;
const Inline = ({ parts }: { parts: RichInline[] }) => (
  <>
    {parts.map((part, index) => part.kind === "bold" ? <strong key={index}>{part.text}</strong>
      : part.kind === "italic" ? <em key={index}>{part.text}</em>
      : part.kind === "link" ? <a key={index} href={part.href} target="_blank" rel="noopener noreferrer nofollow" style={LINK}>{part.text}</a>
      : <Fragment key={index}>{part.text}</Fragment>)}
  </>
);

/** An email written here, with the formatting its writer gave it. Only for our own: a stranger's text is shown as it is (MessageBody). */
export function RichBody({ text }: { text: string }) {
  return (
    <div className="mail-rich">
      {richBlocks(text).map((block, index) => block.kind === "line" ? <div key={index}>{block.inline.length > 0 ? <Inline parts={block.inline} /> : <br />}</div>
        : block.ordered ? <ol key={index}>{block.items.map((item, n) => <li key={n}><Inline parts={item} /></li>)}</ol>
        : <ul key={index}>{block.items.map((item, n) => <li key={n}><Inline parts={item} /></li>)}</ul>)}
    </div>
  );
}
