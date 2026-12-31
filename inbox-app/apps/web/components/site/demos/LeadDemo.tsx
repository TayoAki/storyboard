"use client";

import { useState } from "react";
import { decideAction, parseLead, renderLeadTemplate, type PlannedAction } from "@app/core";
import { Badge, Checkbox, Field, Stack, Textarea } from "@/components/ui";
import { Demo } from "./Demo";
import { email, POLICY, rule } from "./samples";

const FORM = "forms@tillerstudio.example";
const STRANGER = "someone@elsewhere.example";
const START = "Name: Ines Duarte\nEmail: ines@harbourline.example\nCompany: Harbour Line Café\nMessage: Could you quote for terrace planters?";

/** The lead rule on an editable form notification: the app's own parser, template and safety checks. */
export function LeadDemo() {
  const [notice, setNotice] = useState(START);
  const [body, setBody] = useState("Hi {{first_name}},\n\nThanks for writing. I will come back to you today with a few questions about {{company}}.\n\nMara");
  const [trusted, setTrusted] = useState(true);
  const [genuine, setGenuine] = useState(true);
  const [known, setKnown] = useState(false);

  const message = email({ from: trusted ? FORM : STRANGER, subject: "New form submission", body: notice, authPass: genuine });
  const lead = parseLead(message);
  const template = { subject: "Thanks for getting in touch, {{first_name}}", body };
  const written = lead ? renderLeadTemplate(template, lead) : null;
  const action: PlannedAction = { type: "send_lead_email", params: { to: lead?.email ?? "" }, generated: false };
  const owner = rule({ id: "lead", name: "Website leads", kind: "lead_source", trustLevel: "auto_all", leadSource: { trustedSenders: [FORM], template, dailyCap: 20 } });
  const answer = lead
    ? decideAction(action, { matched: true, rule: owner, source: trusted ? "static" : "model", confidence: trusted ? 1 : 0.9, reason: "", actions: [action] }, message, { ...POLICY, leadAlreadyContacted: known })
    : null;

  return (
    <Demo label="A website enquiry being answered" note="Edit the form message, or break one of the checks. Reading, filling in and checking are the app’s own code.">
      <div className="site-demo-cols">
        <Stack gap={4}>
          <Field label="What your website form sent"><Textarea rows={5} value={notice} onChange={(event) => setNotice(event.target.value)} /></Field>
          <Field label="Your reply, written once"><Textarea rows={6} value={body} onChange={(event) => setBody(event.target.value)} /></Field>
          <Stack gap={2}>
            <Checkbox label="It came from the form address you trust" checked={trusted} onChange={(event) => setTrusted(event.target.checked)} />
            <Checkbox label="The sender’s address is genuine" checked={genuine} onChange={(event) => setGenuine(event.target.checked)} />
            <Checkbox label="This person was already emailed" checked={known} onChange={(event) => setKnown(event.target.checked)} />
          </Stack>
        </Stack>
        <div aria-live="polite">
          {!lead || !written || !answer ? (
            <p>No email address was found in the message, so nobody is written to.</p>
          ) : (
            <Stack gap={3}>
              <div><Badge tone={answer.verdict === "apply" ? "good" : answer.verdict === "ask" ? "warn" : "neutral"} icon={answer.verdict === "apply" ? "send" : answer.verdict === "ask" ? "clock" : "close"}>{answer.verdict === "apply" ? "Sent straight away" : answer.verdict === "ask" ? "Waits for your approval" : "Not sent"}</Badge></div>
              <p className="ui-muted">Reason on record: {answer.reason}.</p>
              <div>
                <p><span className="ui-muted">To</span> {lead.email}</p>
                <p><span className="ui-muted">Subject</span> {written.subject}</p>
              </div>
              <p className="site-paper">{written.body}</p>
              <p className="ui-muted">Try a web address or a long sentence as the name. Links and markup are taken out, so a stranger cannot write part of your email.</p>
            </Stack>
          )}
        </div>
      </div>
    </Demo>
  );
}
