"use client";

import { useState } from "react";
import { Badge, Button } from "@/components/ui";
import { Demo } from "./Demo";

const DONE = [
  { id: "receipt", subject: "Your receipt for order 4821", from: "Papertrail Supplies", why: "Rule “Receipts”, matched by a fixed condition", what: "Label “Receipts”, Archive", after: "In the archive, labelled “Receipts”", before: "In the inbox, no label", undo: true },
  { id: "news", subject: "Six ways to use a small window", from: "Field Notes Weekly", why: "Rule “Newsletters”, matched by the AI (93% sure)", what: "Label “Newsletter”, Archive", after: "In the archive, labelled “Newsletter”", before: "In the inbox, no label", undo: true },
  { id: "draft", subject: "Can you quote for the terrace?", from: "Ines Duarte", why: "Rule “Customer questions”, matched by the AI (88% sure)", what: "Draft a reply", after: "A reply is in your drafts", before: "The draft is gone", undo: true },
  { id: "sent", subject: "New form submission", from: "Website form", why: "Rule “Website leads”, matched by a fixed condition", what: "Email the lead", after: "Sent", before: "", undo: false },
];

/** An activity list whose undo buttons work. */
export function UndoDemo() {
  const [undone, setUndone] = useState<string[]>([]);
  const left = DONE.filter((item) => item.undo && !undone.includes(item.id));
  return (
    <Demo label="An activity list" note="Press Undo and watch where each invented email ends up.">
      <div className="site-row" style={{ marginBottom: "var(--s-3)", alignItems: "center" }}>
        <p aria-live="polite">{left.length === 0 ? "Everything that can be undone has been." : `${left.length} of ${DONE.length} can be undone.`}</p>
        {left.length > 1 ? <Button size="sm" icon="undo" onClick={() => setUndone(DONE.filter((item) => item.undo).map((item) => item.id))}>Undo all {left.length}</Button> : undone.length > 0 && <Button size="sm" onClick={() => setUndone([])}>Start again</Button>}
      </div>
      <ul className="site-rows">
        {DONE.map((item) => {
          const back = undone.includes(item.id);
          return (
            <li key={item.id}>
              <div className="site-row">
                <div>
                  <p className="site-subject">{item.subject}</p>
                  <p className="ui-muted">{item.from}. {item.why}.</p>
                  <p style={{ marginTop: 4 }}>{item.what} <span aria-hidden="true">→</span><span className="ui-sr-only">, now: </span> <strong>{back ? item.before : item.after}</strong></p>
                </div>
                {back ? <Badge icon="undo">Undone</Badge> : item.undo ? <Button size="sm" icon="undo" onClick={() => setUndone([...undone, item.id])}>Undo<span className="ui-sr-only">: {item.subject}</span></Button> : <Badge>Sent, cannot be undone</Badge>}
              </div>
            </li>
          );
        })}
      </ul>
    </Demo>
  );
}
