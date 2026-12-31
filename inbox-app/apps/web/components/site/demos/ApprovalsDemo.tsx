"use client";

import { useState } from "react";
import { decideAction, type DecisionSource, type PlannedAction } from "@app/core";
import { Badge, Button, Field, Row, Stack, Textarea } from "@/components/ui";
import { Demo } from "./Demo";
import { email, nameOf, POLICY, rule } from "./samples";

type Item = { id: string; message: ReturnType<typeof email>; action: PlannedAction; what: string; to: string; source: DecisionSource; confidence: number; trust: "suggest" | "auto_reversible" | "auto_all"; text?: string };
const ITEMS: Item[] = [
  {
    id: "reply", message: email({ from: "sam@ferngate.example", name: "Sam Okoro", subject: "Are you open on Saturday?" }), what: "Send a reply", to: "sam@ferngate.example", source: "model", confidence: 0.92, trust: "auto_all",
    action: { type: "reply", params: { body: "x" }, generated: false }, text: "Hello Sam,\n\nYes, we are open on Saturdays from 9 to 1. Come by any time.\n\nMara",
  },
  {
    id: "forward", message: email({ from: "billing@papertrail.example", name: "Papertrail Supplies", subject: "Invoice 4821", authPass: false }), what: "Forward it", to: "bookkeeper@yourcompany.test", source: "static", confidence: 1, trust: "auto_all",
    action: { type: "forward", params: { to: "bookkeeper@yourcompany.test" }, generated: false },
  },
  {
    id: "archive", message: email({ from: "events@quayside.example", name: "Quayside Events", subject: "Your stall for the spring market" }), what: "Archive it", to: "", source: "model", confidence: 0.61, trust: "auto_reversible",
    action: { type: "archive", params: {}, generated: false },
  },
];

/** The review queue with three waiting items. Why each one waits is worked out by the app's own policy. */
export function ApprovalsDemo() {
  const [answers, setAnswers] = useState<Record<string, "yes" | "no">>({});
  const [text, setText] = useState(ITEMS[0]!.text!);
  const waiting = ITEMS.filter((item) => !answers[item.id]).length;
  return (
    <Demo label="A review queue" note="Three invented emails that stopped for a decision. The reasons come from the app’s own safety checks.">
      <div className="site-row" style={{ marginBottom: "var(--s-3)", alignItems: "center" }}>
        <p aria-live="polite"><strong>{waiting === 0 ? "Nothing is waiting" : waiting === 1 ? "1 thing is waiting" : `${waiting} things are waiting`}</strong></p>
        {waiting < ITEMS.length && <Button size="sm" onClick={() => { setAnswers({}); setText(ITEMS[0]!.text!); }}>Start again</Button>}
      </div>
      <ul className="site-rows">
        {ITEMS.map((item) => {
          const owner = rule({ id: item.id, name: "Example", trustLevel: item.trust });
          const { reason } = decideAction(item.action, { matched: true, rule: owner, source: item.source, confidence: item.confidence, reason: "", actions: [item.action] }, item.message, POLICY);
          const answer = answers[item.id];
          return (
            <li key={item.id} style={{ paddingBlock: 18 }}>
              <Stack gap={3}>
                <div className="site-row">
                  <div>
                    <p className="site-subject">{item.message.subject}</p>
                    <p className="ui-muted">From {nameOf(item.message)}</p>
                  </div>
                  {answer ? <Badge tone={answer === "yes" ? "good" : "neutral"} icon={answer === "yes" ? "check" : "close"}>{answer === "yes" ? "Approved" : "Rejected"}</Badge> : <Badge tone="warn" icon="clock">Waiting</Badge>}
                </div>
                <p>{item.what}{item.to && <> to <strong>{item.to}</strong></>}. <span className="ui-muted">Why it waits: {reason}.</span></p>
                {item.text && !answer && <Field label="Read it, or change it"><Textarea rows={5} value={text} onChange={(event) => setText(event.target.value)} /></Field>}
                {answer ? (
                  <p className="ui-muted">{answer === "no" ? "It will not run. The email stays as it is." : item.id === "archive" ? "It runs in a moment. You can still undo it." : "It goes out in a moment. A sent email cannot be undone."}</p>
                ) : (
                  <Row gap={2}>
                    <Button variant="primary" size="sm" onClick={() => setAnswers({ ...answers, [item.id]: "yes" })}>{item.id === "archive" ? "Approve" : "Approve and send"}<span className="ui-sr-only">: {item.message.subject}</span></Button>
                    <Button size="sm" onClick={() => setAnswers({ ...answers, [item.id]: "no" })}>Reject<span className="ui-sr-only">: {item.message.subject}</span></Button>
                  </Row>
                )}
              </Stack>
            </li>
          );
        })}
      </ul>
    </Demo>
  );
}
