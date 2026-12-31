"use client";

import { useState } from "react";
import { Button, Card, Checkbox, Field, FormActions, Grid, Input, NumberInput, Select, Stack, TagInput, Textarea, useApi, useToast } from "@/components/ui";

const SIMPLE_ACTIONS = [
  ["archive", "Archive"],
  ["mark_read", "Mark read"],
  ["star", "Star"],
  ["draft_reply", "Draft a reply (AI writes, you review)"],
] as const;

export function RuleForm() {
  const api = useApi();
  const toast = useToast();
  const [kind, setKind] = useState<"standard" | "lead_source">("standard");
  // Bumped after a save so the fields (including the chip inputs) start empty again.
  const [formKey, setFormKey] = useState(0);

  async function submit(form: FormData) {
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const actions: { type: string; params?: Record<string, string> }[] = [];
    if (text("label")) actions.push({ type: "label", params: { label: text("label") } });
    for (const [type] of SIMPLE_ACTIONS) if (form.get(`action_${type}`)) actions.push({ type });
    if (text("forwardTo")) actions.push({ type: "forward", params: { to: text("forwardTo") } });

    const conditions: Record<string, string> = {};
    if (text("from")) conditions.from = text("from");
    if (text("subject")) conditions.subject = text("subject");

    const payload = {
      name: text("name"),
      kind,
      instructions: text("instructions") || null,
      conditions,
      trustLevel: text("trustLevel"),
      actions,
      leadSource:
        kind === "lead_source"
          ? {
              trustedSenders: text("trustedSenders").split(",").map((value) => value.trim()).filter(Boolean),
              template: { subject: text("templateSubject"), body: text("templateBody") },
              dailyCap: Number(text("dailyCap") || 20),
            }
          : null,
    };

    const result = await api.run("/api/rules", { body: payload });
    if (!result.ok) return;
    toast.success("Rule saved", payload.name);
    setFormKey((value) => value + 1);
  }

  return (
    <Card>
      {/* onSubmit, not action: a form action would clear every field even when the save fails. */}
      <form
        key={formKey}
        onSubmit={(event) => {
          event.preventDefault();
          void submit(new FormData(event.currentTarget));
        }}
      >
        <Stack gap={4}>
          <Grid>
            <Field label="Rule name" required>
              <Input name="name" placeholder="Receipts" />
            </Field>
            <Field label="Type">
              <Select value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>
                <option value="standard">Standard rule</option>
                <option value="lead_source">Lead source (email new leads)</option>
              </Select>
            </Field>
          </Grid>

          {kind === "standard" ? (
            <>
              <Grid>
                <Field label="From" hint="Exact addresses or @domains. Press Enter or comma after each.">
                  <TagInput name="from" placeholder="@stripe.com" />
                </Field>
                <Field label="Subject contains" hint="Comma-separated.">
                  <Input name="subject" placeholder="receipt, invoice" />
                </Field>
              </Grid>
              <Field label="Or describe it in plain English" hint="The AI decides. Leave empty to use only the fixed conditions.">
                <Textarea name="instructions" placeholder="Newsletters and marketing emails I did not ask for" />
              </Field>
            </>
          ) : (
            <>
              <Field label="Trusted senders" hint="The address your form tool sends lead notifications from. Press Enter or comma after each.">
                <TagInput name="trustedSenders" placeholder="notifications@typeform.com" />
              </Field>
              <Grid>
                <Field label="Email subject">
                  <Input name="templateSubject" placeholder="Thanks for getting in touch, {{first_name}}" />
                </Field>
                <Field label="Daily cap" hint="Most emails this rule may send in a day.">
                  <NumberInput name="dailyCap" defaultValue={20} min={1} max={200} />
                </Field>
              </Grid>
              <Field label="Email text" hint={<>Placeholders: {"{{first_name}}"}, {"{{name}}"}, {"{{company}}"}</>}>
                <Textarea name="templateBody" placeholder={"Hi {{first_name}},\n\nThanks for reaching out. I will be in touch shortly."} />
              </Field>
              <Field label="Also catch leads from other senders, described in plain English" hint="These always wait for your approval.">
                <Textarea name="instructions" placeholder="Any email that introduces a potential customer" />
              </Field>
            </>
          )}

          <Grid>
            <Field label="Add label">
              <Input name="label" placeholder={kind === "lead_source" ? "Lead" : "Receipts"} />
            </Field>
            <Field label="Forward to" hint="A fixed address you choose.">
              <Input type="email" name="forwardTo" placeholder="books@yourcompany.com" />
            </Field>
          </Grid>
          <Stack gap={2} role="group" aria-label="Other actions">
            {SIMPLE_ACTIONS.map(([type, label]) => (
              <Checkbox key={type} name={`action_${type}`} label={label} />
            ))}
          </Stack>

          <Field label="How much to trust this rule">
            <Select name="trustLevel" defaultValue={kind === "lead_source" ? "auto_all" : "auto_reversible"} key={kind}>
              <option value="suggest">Suggest only: ask me before every action</option>
              <option value="auto_reversible">Run reversible actions; ask before sending anything</option>
              <option value="auto_all">Also send automatically when the safety checks pass</option>
            </Select>
          </Field>

          <FormActions error={api.error}>
            <Button type="submit" variant="primary" loading={api.busy}>
              Save rule
            </Button>
          </FormActions>
        </Stack>
      </form>
    </Card>
  );
}
