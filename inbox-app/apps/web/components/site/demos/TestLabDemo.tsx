"use client";

import { useState } from "react";
import { explainRules, type Rule } from "@app/core";
import { Badge, Checkbox, Stack } from "@/components/ui";
import { describeRule } from "@/components/rules/summary";
import { Demo } from "./Demo";
import { INBOX, nameOf, rule } from "./samples";

const RULES: Rule[] = [
  rule({ id: "receipts", name: "Receipts", position: 0, conditions: { subject: "receipt, order confirmation, invoice" }, actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }] }),
  rule({ id: "bulk", name: "Newsletters", position: 1, conditions: { mailType: "bulk", body: "unsubscribe" }, actions: [{ type: "label", params: { label: "Newsletter" } }, { type: "archive" }] }),
  rule({ id: "ask", name: "Customer questions", position: 2, instructions: "A customer asks a question", actions: [{ type: "draft_reply" }] }),
];

/** A dry run: the app's own walk through three rules, stopping where only the AI could go on. */
export function TestLabDemo() {
  const [on, setOn] = useState<string[]>(RULES.map((entry) => entry.id));
  const rules = RULES.map((entry) => ({ ...entry, enabled: on.includes(entry.id) }));
  const rows = INBOX.map((message) => {
    const reached = explainRules(message, rules, []).filter((step) => step.walk === "reached");
    return { message, match: reached.find((step) => step.outcome === "match"), ai: reached.find((step) => step.outcome === "ai") };
  });
  const matched = rows.filter((row) => row.match).length;
  const asked = rows.filter((row) => !row.match && row.ai).length;
  return (
    <Demo label="A dry run" note="Switch rules on and off. This example stops where the AI would be asked; a real dry run asks it and shows the answer.">
      <div className="site-demo-cols">
        <Stack gap={3}>
          {RULES.map((entry) => {
            const text = describeRule(entry);
            return <Checkbox key={entry.id} label={entry.name} hint={`When an email ${text.when}, then ${text.then}.`} checked={on.includes(entry.id)} onChange={(event) => setOn(event.target.checked ? [...on, entry.id] : on.filter((id) => id !== entry.id))} />;
          })}
        </Stack>
        <div>
          <p aria-live="polite" style={{ marginBottom: "var(--s-3)" }}><strong>{matched} would match</strong>, {asked} would be shown to the AI, {rows.length - matched - asked} would be left alone. Nothing was changed.</p>
          <ul className="site-rows">
            {rows.map(({ message, match, ai }) => (
              <li key={message.id}>
                <div className="site-row">
                  <div>
                    <p className="site-subject">{message.subject}</p>
                    <p className="ui-muted">{nameOf(message)}</p>
                  </div>
                  {match ? <Badge tone="good">{match.rule.name}</Badge> : ai ? <Badge tone="info">AI decides</Badge> : <Badge>No rule</Badge>}
                </div>
              </li>
            ))}
          </ul>
          {matched > 0 && on.includes("receipts") && <p className="ui-muted" style={{ marginTop: "var(--s-3)" }}>Look closely: “Question about your last invoice” is a person asking something, and the Receipts rule would archive it. That is the kind of mistake a dry run is for.</p>}
        </div>
      </div>
    </Demo>
  );
}
