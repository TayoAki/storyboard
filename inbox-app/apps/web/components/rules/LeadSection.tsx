"use client";

import { renderLeadTemplate } from "@app/core";
import { useState } from "react";
import { Card, CodeBlock, Field, Grid, Input, NumberInput, Stack, TagInput, Textarea } from "@/components/ui";
import { isSenderPattern, SENDER_HELP } from "@/lib/rule-schema";
import type { SectionProps } from "./WhenSection";

const sender = (entry: string) => (isSenderPattern(entry) ? null : SENDER_HELP);

/** Where leads come from: trusted senders, plus an optional AI description for everyone else. */
export function LeadWhenSection({ draft, set, error }: SectionProps) {
  return (
    <Card title="1. When" description="A lead rule watches for emails that tell you about a new lead, such as the notification your website form sends.">
      <Stack gap={4}>
        <Field
          label="Trusted senders"
          required
          hint="The address your form tool sends notifications from. Only leads reported by these senders are emailed without you. With auto mode on in Settings, so are leads who write to you directly."
          error={error("leadSource.trustedSenders")}
        >
          <TagInput value={draft.trustedSenders} onChange={(trustedSenders) => set({ trustedSenders }, "leadSource.trustedSenders")} placeholder="notifications@typeform.com" validate={sender} max={20} />
        </Field>
        <Field
          label="Also catch leads from other senders"
          optional
          hint="Describe them for the AI. Leads found this way always wait for your approval, whatever the trust level."
          error={error("instructions")}
        >
          <Textarea rows={3} value={draft.instructions} onChange={(event) => set({ instructions: event.target.value }, "instructions")} placeholder="Any email that introduces a potential customer" />
        </Field>
      </Stack>
    </Card>
  );
}

/** The email each lead gets, with a live preview. The preview uses the same code that fills the real email. */
export function LeadEmailSection({ draft, set, error }: SectionProps) {
  const [sample, setSample] = useState({ name: "Dana Reyes", company: "Acme Roofing" });
  const preview = renderLeadTemplate({ subject: draft.templateSubject, body: draft.templateBody }, { email: "dana@acme.example", name: sample.name || undefined, company: sample.company || undefined, extractedBy: "parser" });
  return (
    <Card title="2. Then email the lead" description="Every lead gets this exact email. Only the placeholders change.">
      <Stack gap={4}>
        <Field label="Email subject" required error={error("leadSource.template.subject")}>
          <Input value={draft.templateSubject} onChange={(event) => set({ templateSubject: event.target.value }, "leadSource.template.subject")} />
        </Field>
        <Field label="Email text" required error={error("leadSource.template.body")}>
          <Textarea rows={6} value={draft.templateBody} onChange={(event) => set({ templateBody: event.target.value }, "leadSource.template.body")} />
        </Field>
        <div className="ui-muted">
          <strong>Placeholders</strong>
          <ul style={{ margin: "var(--s-1) 0 0", paddingLeft: "var(--s-5)" }}>
            <li><code>{"{{first_name}}"}</code> the lead’s first name, or “there” when the form gave no name</li>
            <li><code>{"{{name}}"}</code> the lead’s full name, or “there”</li>
            <li><code>{"{{company}}"}</code> the lead’s company, or “your company”</li>
          </ul>
          <p style={{ margin: "var(--s-2) 0 0" }}>What a lead typed is cut to one short line with links and markup removed, so it cannot rewrite your email.</p>
        </div>

        <Stack gap={3} role="group" aria-label="Preview">
          <strong>Preview</strong>
          <Grid min={200}>
            <Field label="Sample name" hint="Clear it to see the email for a lead with no name.">
              <Input value={sample.name} onChange={(event) => setSample({ ...sample, name: event.target.value })} />
            </Field>
            <Field label="Sample company">
              <Input value={sample.company} onChange={(event) => setSample({ ...sample, company: event.target.value })} />
            </Field>
          </Grid>
          <div aria-live="polite">
            <div className="ui-muted">To: dana@acme.example (the address found in the notification)</div>
            <div style={{ margin: "var(--s-1) 0 var(--s-2)" }}>
              <span className="ui-muted">Subject:</span> <strong>{preview.subject || "(empty)"}</strong>
            </div>
            <CodeBlock>{preview.body || "(empty)"}</CodeBlock>
          </div>
        </Stack>

        <Field label="Daily cap" required hint="The most lead emails this rule sends on its own in one day. Past that, they wait for your approval." error={error("leadSource.dailyCap")}>
          <NumberInput
            min={1}
            max={200}
            value={Number.isFinite(draft.dailyCap) ? draft.dailyCap : ""}
            onChange={(event) => set({ dailyCap: event.target.value === "" ? Number.NaN : Number(event.target.value) }, "leadSource.dailyCap")}
          />
        </Field>
      </Stack>
    </Card>
  );
}
