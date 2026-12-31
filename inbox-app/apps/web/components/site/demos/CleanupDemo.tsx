"use client";

import { useState } from "react";
import { describeCleanupCriteria, evaluateCleanup, type CleanupCriteria, type ThreadFacts } from "@app/core";
import { Badge, Button, Checkbox, Field, NumberInput, Stack } from "@/components/ui";
import { Demo } from "./Demo";
import { NOW } from "./samples";

const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
type Row = ThreadFacts & { who: string; subject: string; days: number };
const thread = (who: string, subject: string, days: number, facts: Partial<ThreadFacts> = {}): Row => ({
  who, subject, days, lastActivityAt: ago(days), hasReceived: true, inInbox: true, labels: [], senders: [], unread: false, starred: false, replied: false, bulk: false, automated: false, appActed: false, ...facts,
});
const THREADS: Row[] = [
  thread("Field Notes Weekly", "Autumn planting list", 160, { bulk: true }),
  thread("Dealrocket", "48 hours only", 120, { bulk: true }),
  thread("Field Notes Weekly", "The one to keep: soil guide", 150, { bulk: true, starred: true }),
  thread("Garden Guild", "Members’ survey", 110, { bulk: true, replied: true }),
  thread("Ines Duarte", "Photos of the terrace", 200),
  thread("Dealrocket", "Spring is here", 20, { bulk: true }),
  thread("Garden Guild", "This week’s talks", 3, { bulk: true }),
];

/** A cleanup preview: the app's own criteria on seven invented conversations. */
export function CleanupDemo() {
  const [months, setMonths] = useState("3");
  const [starred, setStarred] = useState(true);
  const [replied, setReplied] = useState(true);
  const [ran, setRan] = useState(false);
  const amount = Math.min(120, Math.max(1, Math.floor(Number(months)) || 1));
  const criteria: CleanupCriteria = { scope: "inbox", mode: "all", conditions: [{ kind: "bulk" }, { kind: "older_than", amount, unit: "months" }], excludeStarred: starred, excludeReplied: replied, safetyDays: 7 };
  const rows = THREADS.map((facts) => ({ facts, answer: evaluateCleanup(criteria, facts, NOW) }));
  const count = rows.filter((row) => row.answer.match).length;
  const set = <T,>(apply: (value: T) => void) => (value: T) => { apply(value); setRan(false); };
  return (
    <Demo label="A cleanup preview" note="Change what to look for. The choice of conversations is made by the app’s own code; the conversations are invented.">
      <div className="site-demo-cols">
        <Stack gap={4}>
          <Field label="Newsletters older than (months)"><NumberInput min={1} max={120} value={months} onChange={(event) => set(setMonths)(event.target.value)} /></Field>
          <Checkbox label="Leave starred conversations alone" checked={starred} onChange={(event) => set(setStarred)(event.target.checked)} />
          <Checkbox label="Leave conversations I replied to alone" checked={replied} onChange={(event) => set(setReplied)(event.target.checked)} />
          <p className="site-paper">{describeCleanupCriteria(criteria)}</p>
          <div>
            <Button variant={ran ? "secondary" : "primary"} icon={ran ? "undo" : "archive"} disabled={!ran && count === 0} onClick={() => setRan(!ran)}>{ran ? "Undo this cleanup" : count === 0 ? "Nothing to archive" : `Archive ${count}`}</Button>
          </div>
          <p className="ui-muted" aria-live="polite">{ran ? `${count} archived. Undo puts each one back in the inbox.` : `${count} of ${THREADS.length} conversations would be archived.`}</p>
        </Stack>
        <ul className="site-rows">
          {rows.map(({ facts, answer }) => (
            <li key={facts.subject}>
              <div className="site-row">
                <div>
                  <p className="site-subject">{facts.subject}</p>
                  <p className="ui-muted">{facts.who}, {facts.days} days ago</p>
                </div>
                {answer.match ? <Badge tone={ran ? "neutral" : "warn"} icon="archive">{ran ? "Archived" : "Would go"}</Badge> : <span className="ui-muted">Stays: {answer.why === "no longer meets every condition" ? (facts.bulk ? "too recent" : "not a newsletter") : answer.why}</span>}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </Demo>
  );
}
