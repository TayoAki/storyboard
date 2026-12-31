"use client";

import { useState } from "react";
import { Button, DescriptionList, Row, SegmentedControl, Stack } from "@/components/ui";
import { describeRule, type RuleLike } from "@/components/rules/summary";
import { Demo } from "./Demo";

type Example = { ask: string; rule: RuleLike; note: string };
const EXAMPLES: Record<string, Example> = {
  receipts: {
    ask: "Put receipts and invoices under a label and get them out of my inbox.",
    rule: { conditions: { subject: "receipt, invoice" }, trustLevel: "auto_reversible", actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }] },
    note: "No AI is needed when this rule runs. It looks for two words.",
  },
  delivery: {
    ask: "When a customer asks about delivery times, draft a friendly reply.",
    rule: { instructions: "A customer asks when an order will be delivered", trustLevel: "auto_reversible", actions: [{ type: "draft_reply", params: { guidance: "Friendly. Say we will check and confirm the date." } }] },
    note: "The AI reads each email this rule might fit. The draft waits in your drafts folder.",
  },
  accountant: {
    ask: "Forward bills from my electricity company to my accountant.",
    rule: { conditions: { from: "bills@brightpower.example" }, trustLevel: "suggest", actions: [{ type: "forward", params: { to: "accountant@ledgerhouse.example" } }] },
    note: "It forwards email, so it starts at “Ask me first”. You can raise that later.",
  },
};

/** What describing a rule looks like. The three answers are written in advance; the summary is the app's own. */
export function PlainEnglishDemo() {
  const [id, setId] = useState("receipts");
  const [saved, setSaved] = useState(false);
  const example = EXAMPLES[id]!;
  const text = describeRule(example.rule);
  return (
    <Demo label="A sentence turned into a rule" note="These three answers were written in advance for this page. In the app, the AI writes the proposal, and it can get it wrong.">
      <Stack gap={5}>
        <SegmentedControl label="Example request" value={id} onChange={(value) => { setId(value); setSaved(false); }} options={[{ value: "receipts", label: "Receipts" }, { value: "delivery", label: "Delivery" }, { value: "accountant", label: "Forwarding" }]} />
        <div className="site-demo-cols">
          <div>
            <p className="ui-muted">You write</p>
            <p style={{ fontSize: "1.3rem", lineHeight: 1.4, letterSpacing: "-0.015em", marginTop: "var(--s-2)" }}>{example.ask}</p>
          </div>
          <div>
            <p className="ui-muted" style={{ marginBottom: "var(--s-2)" }}>You get a proposal to check</p>
            <DescriptionList items={[{ term: "When an email", detail: text.when }, { term: "Then", detail: text.then }, { term: "Trust", detail: text.trust }]} />
            <p className="ui-muted" style={{ margin: "var(--s-3) 0" }}>{example.note}</p>
            <Row gap={2}>
              <Button variant="primary" onClick={() => setSaved(true)} disabled={saved}>{saved ? "Rule created" : "Create the rule"}</Button>
              {saved && <Button onClick={() => setSaved(false)}>Start again</Button>}
            </Row>
            <p aria-live="polite" className="ui-muted" style={{ marginTop: "var(--s-2)" }}>{saved ? "Only now does the rule exist. (Here it was pretend.)" : "Until you press this, nothing exists."}</p>
          </div>
        </div>
      </Stack>
    </Demo>
  );
}
