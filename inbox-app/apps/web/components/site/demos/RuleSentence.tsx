"use client";

import { useState } from "react";
import { decideAction, type ActionType, type DecisionSource, type PlannedAction, type Rule, type TrustLevel } from "@app/core";
import { Badge, Button, Icon } from "@/components/ui";
import { Demo } from "./Demo";
import { email, nameOf, POLICY, rule } from "./samples";

type When = { label: string; source: DecisionSource; how: string; message: ReturnType<typeof email> };
const WHEN: Record<string, When> = {
  enquiry: { label: "a website enquiry", source: "static", how: "The sender is the form you named, so no AI is needed.", message: email({ from: "forms@tillerstudio.example", name: "Website form", subject: "New enquiry from Ines Duarte" }) },
  invoice: { label: "an invoice from a supplier", source: "static", how: "“Invoice” is in the subject, so no AI is needed.", message: email({ from: "billing@papertrail.example", name: "Papertrail Supplies", subject: "Invoice 4821" }) },
  question: { label: "a question from a customer", source: "model", how: "The AI read the email and was 90% sure.", message: email({ from: "sam@ferngate.example", name: "Sam Okoro", subject: "Can we move Thursday’s delivery?" }) },
};
type Then = { label: string; type: ActionType; generated?: boolean; done: string; undo: boolean };
const THEN: Record<string, Then> = {
  send: { label: "send my standard reply", type: "reply", done: "Your reply was sent.", undo: false },
  draft: { label: "draft a reply for me", type: "draft_reply", generated: true, done: "A reply is in your drafts. Nothing was sent.", undo: true },
  file: { label: "label it and archive it", type: "archive", done: "Labelled and moved out of the inbox.", undo: true },
  forward: { label: "forward it to my bookkeeper", type: "forward", done: "Forwarded to the address you typed.", undo: false },
};
const TRUST: Record<TrustLevel, string> = { suggest: "ask me first", auto_reversible: "do only what can be undone", auto_all: "go ahead if the checks pass" };
const SENDER = { yes: "checks out", no: "might be forged" };

/** The home page's example: a rule as one sentence, judged by the same function that judges real email. */
export function RuleSentence() {
  const [when, setWhen] = useState("enquiry");
  const [then, setThen] = useState("send");
  const [trust, setTrust] = useState<TrustLevel>("auto_all");
  const [sender, setSender] = useState<keyof typeof SENDER>("yes");
  const [undone, setUndone] = useState(false);
  const change = <T,>(set: (value: T) => void) => (value: T) => { set(value); setUndone(false); };

  const arrived = WHEN[when]!;
  const wanted = THEN[then]!;
  const lead = when === "enquiry" && wanted.type === "reply";
  const type: ActionType = lead ? "send_lead_email" : wanted.type;
  const action: PlannedAction = { type, params: { to: "bookkeeper@yourcompany.test", body: "Thanks for getting in touch." }, generated: !!wanted.generated };
  const owner: Rule = rule({ id: "sentence", name: "Example", trustLevel: trust, kind: when === "enquiry" ? "lead_source" : "standard", leadSource: when === "enquiry" ? { trustedSenders: [arrived.message.from.email], template: { subject: "", body: "" }, dailyCap: 20 } : null });
  const confidence = arrived.source === "model" ? 0.9 : 1;
  const answer = decideAction(action, { matched: true, rule: owner, source: arrived.source, reason: "", confidence, actions: [action] }, { ...arrived.message, authPass: sender === "yes" }, POLICY);
  const runs = answer.verdict === "apply";

  return (
    <Demo label="A rule you can change" note="Change the underlined words. The answer comes from the same code that judges real email.">
      <p className="site-sentence">
        When <Pick label="What arrives" value={when} onChange={change(setWhen)} options={Object.entries(WHEN).map(([value, item]) => [value, item.label])} /> arrives,{" "}
        <Pick label="What to do" value={then} onChange={change(setThen)} options={Object.entries(THEN).map(([value, item]) => [value, item.label])} />. For this rule,{" "}
        <Pick label="How much to trust the rule" value={trust} onChange={change(setTrust)} options={Object.entries(TRUST)} />. Today the sender’s address{" "}
        <Pick label="Whether the sender is genuine" value={sender} onChange={change(setSender)} options={Object.entries(SENDER)} />.
      </p>
      <div style={{ marginTop: "var(--s-5)", paddingTop: "var(--s-4)", borderTop: "1px solid var(--line)" }} aria-live="polite">
        <div className="site-row">
          <div>
            <p className="site-subject">{arrived.message.subject}</p>
            <p className="ui-muted">From {nameOf(arrived.message)}. {arrived.how}</p>
          </div>
          <Badge tone={undone ? "neutral" : runs ? "good" : "warn"} icon={undone ? "undo" : runs ? "check" : "clock"}>{undone ? "Undone" : runs ? "Done" : "Waiting for you"}</Badge>
        </div>
        <div className="site-row" style={{ marginTop: "var(--s-3)", alignItems: "center" }}>
          <p>
            {undone ? "Put back the way it was." : runs ? wanted.done : "Nothing has happened yet. It waits in the review queue until you say yes or no."}{" "}
            <span className="ui-muted">Reason on record: {answer.reason}.</span>
          </p>
          {runs && !undone && (wanted.undo ? <Button size="sm" icon="undo" onClick={() => setUndone(true)}>Undo</Button> : <span className="ui-muted"><Icon name="info" size={14} style={{ verticalAlign: "-2px" }} /> A sent email cannot be undone</span>)}
        </div>
      </div>
    </Demo>
  );
}

function Pick<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (value: T) => void; options: [string, string][] }) {
  return (
    <select className="site-pick" aria-label={label} value={value} onChange={(event) => onChange(event.target.value as T)}>
      {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </select>
  );
}
