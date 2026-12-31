"use client";

import { buildTemplateRule, splitSenders, templateDefaults, TRUST_LEVEL_TEXT, type RuleTemplate } from "@app/core";
import { useState } from "react";
import { Alert, Button, Dialog, Field, Input, NumberInput, Stack, TagInput, Textarea, useApi, useToast } from "@/components/ui";

/** Create the rule for a template through the rules API. Returns an error text, or null on success. */
export async function addTemplate(
  api: ReturnType<typeof useApi>,
  template: RuleTemplate,
  values: Record<string, string>,
): Promise<{ error: string | null; fieldErrors?: Record<string, string> }> {
  const built = buildTemplateRule(template, values);
  if (!built.ok) return { error: "Check the highlighted fields.", fieldErrors: built.errors };
  const result = await api.run("/api/rules", { body: { ...built.rule, enabled: true } });
  return { error: result.ok ? null : result.error };
}

const senderProblem = (entry: string) => (/^(@?[^\s@,]+)?@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(entry.trim()) ? null : "Enter an address or a domain starting with @.");

/** The form shown before adding a template that has values to fill in or review. */
export function AddTemplateDialog({ template, onClose, onAdded }: { template: RuleTemplate; onClose: () => void; onAdded: (template: RuleTemplate) => void }) {
  const api = useApi();
  const toast = useToast();
  const [values, setValues] = useState<Record<string, string>>(() => templateDefaults(template));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (key: string, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors(({ [key]: _, ...rest }) => rest);
  };
  const isLead = template.rule.kind === "lead_source";

  async function submit() {
    const result = await addTemplate(api, template, values);
    if (result.fieldErrors) return setErrors(result.fieldErrors);
    if (result.error) return;
    toast.success(`Rule “${template.name}” added`);
    onAdded(template);
    onClose();
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      title={`Add “${template.name}”`}
      description={template.matches}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={api.busy} onClick={submit}>
            Add rule
          </Button>
        </>
      }
    >
      <Stack gap={4}>
        {isLead && (
          <Alert tone="warn" title="This rule can send email without asking">
            It emails the address found in the form notification, using exactly the text you write below. It only does that when the notification comes from the sender you
            list here and passes authentication. Everything else waits in the review queue.
          </Alert>
        )}
        {(template.fields ?? []).map((field, index) => (
          <Field key={field.key} label={field.label} hint={field.hint} error={errors[field.key]} required={field.defaultValue === undefined}>
            {field.kind === "senders" ? (
              <TagInput
                value={splitSenders(values[field.key] ?? "")}
                onChange={(list) => set(field.key, list.join(", "))}
                validate={senderProblem}
                max={20}
                placeholder={isLead ? "notifications@your-form-tool.com" : "name@example.com or @example.com"}
                {...(index === 0 ? { "data-autofocus": true } : {})}
              />
            ) : field.kind === "textarea" ? (
              <Textarea rows={7} value={values[field.key] ?? ""} onChange={(event) => set(field.key, event.target.value)} maxLength={5000} />
            ) : field.kind === "number" ? (
              <NumberInput min={field.min} max={field.max} value={values[field.key] ?? ""} onChange={(event) => set(field.key, event.target.value)} />
            ) : (
              <Input value={values[field.key] ?? ""} onChange={(event) => set(field.key, event.target.value)} maxLength={200} />
            )}
          </Field>
        ))}
        <p className="ui-muted">
          {TRUST_LEVEL_TEXT[template.rule.trustLevel].label}: {TRUST_LEVEL_TEXT[template.rule.trustLevel].meaning} You can change or delete the rule at any time on the Rules
          screen.
        </p>
        {api.error && (
          <Alert tone="bad" title="The rule was not added">
            {api.error}
          </Alert>
        )}
      </Stack>
    </Dialog>
  );
}
