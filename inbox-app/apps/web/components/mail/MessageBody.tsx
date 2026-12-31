"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { Badge, Button } from "@/components/ui";
import { linkify, splitQuoted, type Segment } from "./body";

const TEXT: CSSProperties = { whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: 1.55, fontSize: "var(--text-md)" };

/**
 * Email text, printed as text. Nothing from the email is ever treated as
 * markup: tags show as the characters they are, no picture or other remote
 * content is loaded, and only plain http(s) addresses become links. A link
 * shows the address exactly as written, opens in a new tab without telling
 * the site where the click came from, and names its real destination when
 * the written address could mislead.
 */
export function BodyText({ text, muted }: { text: string; muted?: boolean }) {
  const segments = useMemo(() => linkify(text), [text]);
  return (
    <div style={muted ? { ...TEXT, color: "var(--muted)" } : TEXT}>
      {segments.map((segment, index) => (
        <Piece key={index} segment={segment} />
      ))}
    </div>
  );
}

function Piece({ segment }: { segment: Segment }) {
  if (segment.type === "text") return <>{segment.text}</>;
  if (segment.type === "unsafe") {
    return (
      <>
        <span>{segment.text}</span>{" "}
        <Badge tone="warn" icon="alert">
          Not made a link. {segment.reason} {segment.host}
        </Badge>
      </>
    );
  }
  return (
    <>
      <a href={segment.href} title={segment.href} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" style={{ color: "var(--accent)", textDecoration: "underline" }}>
        {segment.text}
      </a>
      {segment.showHost && <span className="ui-muted"> (goes to {segment.host})</span>}
    </>
  );
}

/** A message's text with the quoted earlier mail folded away behind a button. */
export function MessageBody({ body }: { body: string }) {
  const { visible, quoted } = useMemo(() => splitQuoted(body), [body]);
  const [open, setOpen] = useState(false);
  if (!body.trim()) return <p className="ui-muted">This message has no text.</p>;
  return (
    <div>
      <BodyText text={visible} />
      {quoted !== null && (
        <div style={{ marginTop: "var(--s-3)" }}>
          <Button size="sm" variant="ghost" icon={open ? "chevron-up" : "chevron-down"} aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Hide quoted text" : "Show quoted text"}
          </Button>
          {open && (
            <div style={{ marginTop: "var(--s-2)", paddingLeft: "var(--s-3)", borderLeft: "3px solid var(--line)" }}>
              <BodyText text={quoted} muted />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
