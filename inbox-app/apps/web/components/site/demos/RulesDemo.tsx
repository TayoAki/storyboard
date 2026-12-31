"use client";

import { useState } from "react";
import { evaluateRule } from "@app/core";
import { Badge, Button, Field, Input, Row, Stack } from "@/components/ui";
import { Demo } from "./Demo";
import { INBOX, nameOf, rule } from "./samples";

const STARTS = [
  { label: "Receipts", subject: "receipt, order confirmation", from: "", except: "" },
  { label: "Anything with “invoice”", subject: "invoice", from: "", except: "" },
  { label: "The same, but not questions", subject: "invoice, receipt", from: "", except: "question" },
  { label: "One company", subject: "", from: "@harbourline.example", except: "" },
];

/** Fixed conditions, tried on seven invented emails by the app's own matching. */
export function RulesDemo() {
  const [subject, setSubject] = useState(STARTS[0]!.subject);
  const [from, setFrom] = useState("");
  const [except, setExcept] = useState("");
  const conditions = { ...(subject.trim() ? { subject } : {}), ...(from.trim() ? { from } : {}), ...(except.trim() ? { notSubject: except } : {}) };
  const tested = rule({ id: "try", name: "Example", conditions, actions: [{ type: "archive" }] });
  const hits = INBOX.filter((message) => evaluateRule(tested, message) === "match");
  return (
    <Demo label="A rule tried on example email" note="Type your own words. The matching below is the app’s own; the emails are invented.">
      <div className="site-demo-cols">
        <Stack gap={4}>
          <Field label="Subject contains" hint="Any one of these, with commas between them."><Input value={subject} onChange={(event) => setSubject(event.target.value)} /></Field>
          <Field label="From" hint="An address, or @company.com for everyone there."><Input value={from} onChange={(event) => setFrom(event.target.value)} /></Field>
          <Field label="Except when the subject contains"><Input value={except} onChange={(event) => setExcept(event.target.value)} /></Field>
          <Row gap={2}>
            {STARTS.map((start) => <Button key={start.label} size="sm" onClick={() => { setSubject(start.subject); setFrom(start.from); setExcept(start.except); }}>{start.label}</Button>)}
          </Row>
        </Stack>
        <div>
          <p aria-live="polite" style={{ marginBottom: "var(--s-3)" }}><strong>{hits.length} of {INBOX.length}</strong> emails match</p>
          <ul className="site-rows">
            {INBOX.map((message) => {
              const hit = hits.includes(message);
              return (
                <li key={message.id}>
                  <div className="site-row">
                    <div>
                      <p className="site-subject">{message.subject}</p>
                      <p className="ui-muted">{nameOf(message)}</p>
                    </div>
                    {hit ? <Badge tone="good" icon="check">Label and archive</Badge> : <Badge>Left alone</Badge>}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </Demo>
  );
}
