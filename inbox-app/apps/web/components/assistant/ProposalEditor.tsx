"use client";

import type { RuleDraft } from "@app/db";
import { useState } from "react";
import { Button, Checkbox, Field, Grid, Input, NumberInput, Select, Stack, TagInput, Textarea } from "@/components/ui";
import { ActionsEditor } from "./ActionsEditor";
import { MoreSettings } from "./MoreSettings";
import { EMPTY_LEAD, TRUST_CHOICES, joinList, problems, sendsMail, senderProblem, splitList, summarize } from "./rule-draft";

const heading = { fontSize: "0.8rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--muted)", margin: 0 } as const;

/**
 * A proposed rule as a sentence, followed by every one of its fields, all
 * editable. The sentence follows the fields as they change, so what the user
 * reads is what will be saved.
 */
export function ProposalEditor({ value: rule, onChange, nameError, existing = false, folded = false }: { value: RuleDraft; onChange: (rule: RuleDraft) => void; nameError?: string | null; /** The rule already exists and is being changed, not created. */ existing?: boolean; /** Show only the sentence until "Edit details" is pressed. Opens by itself when something must be filled in. */ folded?: boolean }) {
  const [open, setOpen] = useState(!folded);
  // Opened by what is missing, it stays open once that is filled in.
  const mustOpen = Boolean(nameError) || problems(rule).length > 0;
  if (mustOpen && !open) setOpen(true);
  const set = (patch: Partial<RuleDraft>) => onChange({ ...rule, ...patch });
  const setCondition = (key: keyof RuleDraft["conditions"], items: string[]) => {
    const conditions = { ...rule.conditions };
    if (items.length) conditions[key] = joinList(items);
    else delete conditions[key];
    set({ conditions });
  };
  const lead = rule.leadSource ?? EMPTY_LEAD;
  const setLead = (patch: Partial<typeof lead>) => set({ leadSource: { ...lead, ...patch } });
  const fixedCount = Object.entries(rule.conditions).filter(([key, item]) => key !== "notFrom" && key !== "notSubject" && item?.trim()).length + (rule.instructions?.trim() ? 1 : 0);

  return (
    <Stack gap={5}>
      <p style={{ margin: 0, padding: "var(--s-3) var(--s-4)", background: "var(--panel-2)", borderRadius: "var(--radius, 8px)", lineHeight: 1.5 }} aria-live="polite" data-testid="rule-summary">
        {folded && <strong>{rule.name}<br /></strong>}
        {summarize(rule)}
      </p>
      {!open && <div><Button size="sm" icon="edit" aria-expanded={false} onClick={() => setOpen(true)}>Edit details</Button></div>}
      {open && <>
      <Grid>
        <Field label="Rule name" required error={nameError}>
          <Input value={rule.name} onChange={(event) => set({ name: event.target.value })} maxLength={80} />
        </Field>
        <Field label="Type">
          <Select
            value={rule.kind}
            onChange={(event) => {
              const kind = event.target.value as RuleDraft["kind"];
              set({ kind, leadSource: kind === "lead_source" ? lead : null });
            }}
            options={[{ value: "standard", label: "Standard rule" }, { value: "lead_source", label: "Lead source (email new leads)" }]}
          />
        </Field>
      </Grid>

      <Stack gap={3}>
        <h4 style={heading}>Which emails</h4>
        {rule.kind === "standard" ? (
          <>
            <Grid>
              <Field label="From" hint="Addresses or @domains. Checked for free, without the AI.">
                <TagInput value={splitList(rule.conditions.from)} onChange={(items) => setCondition("from", items.map((item) => item.toLowerCase()))} validate={senderProblem} placeholder="@shop.com" />
              </Field>
              <Field label="Subject contains" hint="Any one of these words or phrases.">
                <TagInput value={splitList(rule.conditions.subject)} onChange={(items) => setCondition("subject", items)} placeholder="receipt" />
              </Field>
            </Grid>
            <Grid>
              <Field label="Text contains" optional hint="Words or phrases anywhere in the email.">
                <TagInput value={splitList(rule.conditions.body)} onChange={(items) => setCondition("body", items)} />
              </Field>
              <Field label="Sent to" optional hint="One of your own addresses.">
                <TagInput value={splitList(rule.conditions.to)} onChange={(items) => setCondition("to", items.map((item) => item.toLowerCase()))} validate={senderProblem} />
              </Field>
            </Grid>
            <Field label="Or describe the emails" optional hint="The AI reads each email against this. Leave empty to use only the fixed conditions above.">
              <Textarea rows={2} value={rule.instructions ?? ""} onChange={(event) => set({ instructions: event.target.value || null })} maxLength={2000} />
            </Field>
            {fixedCount > 1 && (
              <Field label="When there are several conditions">
                <Select
                  value={rule.matchMode}
                  onChange={(event) => set({ matchMode: event.target.value as RuleDraft["matchMode"] })}
                  options={[{ value: "all", label: "All of them must hold" }, { value: "any", label: "One is enough" }]}
                />
              </Field>
            )}
          </>
        ) : (
          <>
            <Field label="Trusted senders" required hint="The address your form tool sends lead notifications from. Only these can have the app email somebody else without your approval, so the assistant never guesses it.">
              <TagInput value={lead.trustedSenders} onChange={(items) => setLead({ trustedSenders: items.map((item) => item.toLowerCase()) })} validate={senderProblem} placeholder="notifications@yourformtool.com" max={20} />
            </Field>
            <Field label="Also catch leads from other senders" optional hint="Described in plain English. These always wait for your approval.">
              <Textarea rows={2} value={rule.instructions ?? ""} onChange={(event) => set({ instructions: event.target.value || null })} maxLength={2000} />
            </Field>
          </>
        )}
        <MoreSettings rule={rule} onChange={set} />
      </Stack>

      <Stack gap={3}>
        <h4 style={heading}>What to do</h4>
        {rule.kind === "lead_source" && (
          <>
            <Grid>
              <Field label="Subject of the email to the lead" required>
                <Input value={lead.template.subject} onChange={(event) => setLead({ template: { ...lead.template, subject: event.target.value } })} maxLength={200} />
              </Field>
              <Field label="Daily cap" hint="Most emails this rule may send in a day.">
                <NumberInput value={lead.dailyCap} min={1} max={200} onChange={(event) => setLead({ dailyCap: Math.min(200, Math.max(1, Number(event.target.value) || 1)) })} />
              </Field>
            </Grid>
            <Field label="Email to the lead" required hint={<>You can use {"{{first_name}}"}, {"{{name}}"} and {"{{company}}"}.</>}>
              <Textarea rows={5} value={lead.template.body} onChange={(event) => setLead({ template: { ...lead.template, body: event.target.value } })} maxLength={5000} />
            </Field>
          </>
        )}
        <ActionsEditor actions={rule.actions} onChange={(actions) => set({ actions })} />
      </Stack>

      <Stack gap={3}>
        <h4 style={heading}>How much to trust it</h4>
        <Field
          label="Trust level"
          hint={sendsMail(rule) ? "Sent mail cannot be undone. Start by approving each one, and raise this once you have seen it work." : "Everything this rule does can be undone from the Activity screen."}
        >
          <Select value={rule.trustLevel} onChange={(event) => set({ trustLevel: event.target.value as RuleDraft["trustLevel"] })} options={TRUST_CHOICES} />
        </Field>
        <Checkbox label={existing ? "The rule is on" : "Turn the rule on as soon as it is created"} checked={rule.enabled} onChange={(event) => set({ enabled: event.target.checked })} />
      </Stack>
      </>}
    </Stack>
  );
}
