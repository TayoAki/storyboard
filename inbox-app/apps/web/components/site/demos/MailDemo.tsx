"use client";

import { useState, type KeyboardEvent } from "react";
import { Badge, Button, Kbd, Row } from "@/components/ui";
import { Demo } from "./Demo";
import { INBOX, nameOf } from "./samples";

const NOTE: Record<number, string> = { 0: "Rule “Receipts” acted on this", 4: "Rule “Customer questions” left a draft" };

/** A small inbox that answers to the mail screen's own keys while it has focus. */
export function MailDemo() {
  const [at, setAt] = useState(0);
  const [archived, setArchived] = useState<string[]>([]);
  const [starred, setStarred] = useState<string[]>([]);
  const [last, setLast] = useState("");
  const rows = INBOX.map((message, index) => ({ message, index })).filter((row) => !archived.includes(row.message.id));
  const current = rows[Math.min(at, rows.length - 1)];
  const archive = (id: string, subject: string) => { setArchived([...archived, id]); setLast(`Archived “${subject}”`); };
  const star = (id: string, subject: string) => { const on = starred.includes(id); setStarred(on ? starred.filter((entry) => entry !== id) : [...starred, id]); setLast(`${on ? "Removed the star from" : "Starred"} “${subject}”`); };
  const undo = () => { setArchived(archived.slice(0, -1)); setLast("Put back"); };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "j" || event.key === "ArrowDown") setAt(Math.min(rows.length - 1, at + 1));
    else if (event.key === "k" || event.key === "ArrowUp") setAt(Math.max(0, Math.min(at, rows.length - 1) - 1));
    else if (event.key === "e" && current) archive(current.message.id, current.message.subject);
    else if (event.key === "s" && current) star(current.message.id, current.message.subject);
    else return;
    event.preventDefault();
  };
  return (
    <Demo label="A small inbox" note="Click the list, or tab to it, then use the keys. They are the same as on the real mail screen.">
      <Row gap={4} style={{ marginBottom: "var(--s-3)" }}>
        <span><Kbd>j</Kbd> <Kbd>k</Kbd> move</span><span><Kbd>e</Kbd> archive</span><span><Kbd>s</Kbd> star</span>
        {archived.length > 0 && <Button size="sm" icon="undo" onClick={undo}>Undo archive</Button>}
      </Row>
      <div role="group" tabIndex={0} aria-label="Example inbox. J and K move, E archives, S stars." onKeyDown={onKeyDown} style={{ borderRadius: "var(--radius-sm)" }}>
        <ul className="site-rows">
          {rows.map(({ message, index }, position) => (
            <li key={message.id} aria-current={message === current?.message || undefined} onClick={() => setAt(position)} style={{ paddingInline: 12, background: message === current?.message ? "var(--panel-2)" : undefined }}>
              <div className="site-row">
                <div>
                  <p className="site-subject">{starred.includes(message.id) && <span aria-label="Starred">★ </span>}{message.subject}</p>
                  <p className="ui-muted">{nameOf(message)}</p>
                </div>
                {NOTE[index] && <Badge tone="good">{NOTE[index]}</Badge>}
              </div>
            </li>
          ))}
          {rows.length === 0 && <li>The inbox is empty.</li>}
        </ul>
      </div>
      <p className="ui-muted" aria-live="polite" style={{ marginTop: "var(--s-3)", minHeight: "1.5em" }}>{last}</p>
    </Demo>
  );
}
