"use client";

import { useState } from "react";
import { Badge, Button, Row, SegmentedControl } from "@/components/ui";
import { Demo } from "./Demo";

type Side = "mine" | "theirs";
type Item = { id: string; side: Side | "done"; who: string; subject: string; why: string; days: number; urgent?: boolean };
const START: Item[] = [
  { id: "a", side: "mine", who: "Ines Duarte", subject: "Can you quote for the terrace?", why: "Asks for a price and a date to visit.", days: 5 },
  { id: "b", side: "mine", who: "Sam Okoro", subject: "Delivery is blocked at the gate", why: "The driver needs an answer now.", days: 0, urgent: true },
  { id: "c", side: "mine", who: "Theo Brandt", subject: "Spring market stall", why: "Wants to know if you are coming.", days: 2 },
  { id: "d", side: "theirs", who: "Papertrail Supplies", subject: "Two boxes were missing", why: "You asked when the rest will arrive.", days: 4 },
];
const LATE = 3;

/** Who owes whom an answer, as two lists that change when somebody writes. */
export function RepliesDemo() {
  const [items, setItems] = useState(START);
  const [side, setSide] = useState<Side>("mine");
  const count = (which: Side) => items.filter((item) => item.side === which).length;
  const move = (id: string, to: Item["side"], why?: string) => setItems(items.map((item) => (item.id === id ? { ...item, side: to, days: to === "done" ? item.days : 0, urgent: false, why: why ?? item.why } : item)));
  const shown = items.filter((item) => item.side === side).sort((x, y) => y.days - x.days);
  return (
    <Demo label="Two lists of conversations" note="Answer someone and watch the conversation change sides. Invented people; the judgement is written in advance.">
      <Row gap={3} style={{ marginBottom: "var(--s-3)" }}>
        <SegmentedControl<Side> label="Which list" value={side} onChange={setSide} options={[{ value: "mine", label: `Needs my reply (${count("mine")})` }, { value: "theirs", label: `Waiting on them (${count("theirs")})` }]} />
        {items !== START && <Button size="sm" onClick={() => setItems(START)}>Start again</Button>}
      </Row>
      <ul className="site-rows" aria-live="polite">
        {shown.length === 0 && <li>{side === "mine" ? "Nobody is waiting on you." : "You are not waiting on anyone."}</li>}
        {shown.map((item) => (
          <li key={item.id}>
            <div className="site-row">
              <div>
                <p className="site-subject">{item.who} {item.urgent && <Badge tone="bad">Urgent</Badge>} {item.days >= LATE && <Badge tone="warn">Overdue</Badge>}</p>
                <p>{item.subject}</p>
                <p className="ui-muted">{item.why} {item.days === 0 ? "Today." : `${item.days} days.`}</p>
              </div>
              <Row gap={2}>
                {side === "mine" ? <Button size="sm" onClick={() => move(item.id, "theirs", "You wrote last.")}>I replied<span className="ui-sr-only"> to {item.who}</span></Button> : <Button size="sm" onClick={() => move(item.id, "mine", "They wrote back.")}>They replied<span className="ui-sr-only">: {item.who}</span></Button>}
                <Button size="sm" onClick={() => move(item.id, "done")}>Done<span className="ui-sr-only">: {item.subject}</span></Button>
              </Row>
            </div>
          </li>
        ))}
      </ul>
    </Demo>
  );
}
