"use client";

import { useState } from "react";
import { findMessageUnsubscribeLink, suggestSender } from "@app/core";
import { Badge, Button, Row } from "@/components/ui";
import { Demo } from "./Demo";

const SENDERS = [
  { name: "Field Notes Weekly", recent: 9, total: 31, archived: 29, keptByRule: 0, body: "This week in small gardens. Unsubscribe: https://fieldnotes.example/unsubscribe" },
  { name: "Dealrocket", recent: 14, total: 40, archived: 12, keptByRule: 0, body: "Last chance! To stop receiving these, go to https://dealrocket.example/opt-out" },
  { name: "Tallow Bank", recent: 3, total: 18, archived: 0, keptByRule: 18, body: "Your statement is ready." },
  { name: "Ines Duarte", recent: 2, total: 2, archived: 0, keptByRule: 0, body: "We would like planters along the whole wall." },
];

/** Which senders deserve a look, and why: the app's own test on invented counts. */
export function SendersDemo() {
  const [stopped, setStopped] = useState<string[]>([]);
  const rows = SENDERS.map((sender) => {
    const link = findMessageUnsubscribeLink({ bodyText: sender.body, headers: {} });
    return { ...sender, link, look: suggestSender({ ...sender, hasUnsubscribeLink: !!link }) };
  }).sort((a, b) => (b.look?.score ?? 0) - (a.look?.score ?? 0));
  return (
    <Demo label="A list of senders" note="Invented senders. Who is worth a look, and why, is worked out by the app’s own code.">
      <ul className="site-rows">
        {rows.map((row) => {
          const off = stopped.includes(row.name);
          return (
            <li key={row.name}>
              <div className="site-row">
                <div>
                  <p className="site-subject">{row.name} {row.look && !off && <Badge tone="warn">Worth a look</Badge>} {off && <Badge>Not shown</Badge>}</p>
                  <p className="ui-muted">{row.look ? row.look.reasons.join(". ") : `${row.total} emails. ${row.keptByRule ? "Your rules keep them in the inbox" : "Too few to judge"}`}.</p>
                  {row.link && <p className="ui-muted">Unsubscribe page: {row.link.host}. You open it yourself.</p>}
                </div>
                <Button size="sm" onClick={() => setStopped(off ? stopped.filter((name) => name !== row.name) : [...stopped, row.name])}>{off ? "See them again" : "Stop seeing them"}<span className="ui-sr-only">: {row.name}</span></Button>
              </div>
            </li>
          );
        })}
      </ul>
      <Row style={{ marginTop: "var(--s-3)" }}><p className="ui-muted" aria-live="polite">{stopped.length ? `New emails from ${stopped.join(" and ")} would be labelled and archived. Nothing is deleted.` : "Nothing is stopped."}</p></Row>
    </Demo>
  );
}
