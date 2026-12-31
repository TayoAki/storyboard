"use client";

import { SOURCE_LABEL, sourcesFor, toolStepProblems, toolFields, type StepValue, type StepValues, type ToolField, type ValueSource } from "@app/core";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button, Card, Field, FormActions, Grid, Input, LinkButton, Select, Stack, useApi, useToast } from "@/components/ui";
import { FieldInput } from "./FieldInput";

export type ToolChoice = { id: string; name: string; title: string | null; connectionName: string; inputSchema: unknown };
type Props = { tools: ToolChoice[]; step?: { id: string; name: string; toolId: string; values: StepValues }; suggested?: { name: string; toolId?: string } };

/** Make or change a step: one tool, and where each of its values comes from. */
export function StepForm({ tools, step, suggested }: Props) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const [name, setName] = useState(step?.name ?? suggested?.name ?? "");
  const [toolId, setToolId] = useState(step?.toolId ?? suggested?.toolId ?? (tools.length === 1 ? tools[0]!.id : ""));
  const [values, setValues] = useState<StepValues>(step?.values ?? {});
  const [tried, setTried] = useState(false);
  const tool = tools.find((entry) => entry.id === toolId);
  const { fields, skipped } = useMemo(() => toolFields(tool?.inputSchema), [tool]);
  const problems = toolStepProblems(tool?.inputSchema, values);

  const save = async () => {
    setTried(true);
    if (!name.trim() || !tool || Object.keys(problems).length) return;
    const result = await api.run<{ id: string }>(step ? `/api/tools/steps/${step.id}` : "/api/tools/steps", { method: step ? "PUT" : "POST", body: step ? { name, values } : { name, toolId, values } });
    if (!result.ok) return;
    toast.success(step ? "The step is saved" : "The step is ready for your rules");
    if (!step) router.push(`/tools/steps/${result.data.id}`);
  };
  return (
    <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Stack gap={5}>
        <Card>
          <Grid min={260} style={{ alignItems: "start" }}>
            <Field label="Name of the step" hint="You choose it by this name in a rule." error={tried && !name.trim() ? "Give the step a name." : undefined}><Input value={name} maxLength={80} placeholder="Card for a new lead" onChange={(event) => setName(event.target.value)} /></Field>
            <Field label="Tool" hint={step ? "A step keeps its tool. For another tool, make another step." : "Only tools you have allowed are listed."} error={tried && !tool ? "Choose a tool." : undefined}>
              <Select value={toolId} disabled={Boolean(step)} placeholder="Choose a tool" options={tools.map((entry) => ({ value: entry.id, label: `${entry.title ?? entry.name} (${entry.connectionName})` }))} onChange={(event) => { setToolId(event.target.value); setValues({}); setTried(false); }} />
            </Field>
          </Grid>
        </Card>
        {tool && (
          <Card title="What it is given" description="Everything taken from the email is cut to 200 characters. You see every value before a call is sent.">
            <Stack gap={5}>
              {fields.length === 0 && <span className="ui-muted">This tool needs no values.</span>}
              {fields.map((field) => <ValueRow key={field.name} field={field} value={values[field.name]} onChange={(value) => setValues((now) => ({ ...now, [field.name]: value }))} error={tried ? problems[field.name] : undefined} />)}
              {skipped.length > 0 && <span className="ui-muted">Not offered here, because of its name or because there are too many: {skipped.slice(0, 5).join(", ")}.</span>}
            </Stack>
          </Card>
        )}
        <FormActions error={api.error}>
          <Button type="submit" variant="primary" loading={api.busy}>{step ? "Save" : "Save the step"}</Button>
          <LinkButton href="/tools/steps">{step ? "Back to steps" : "Cancel"}</LinkButton>
        </FormActions>
      </Stack>
    </form>
  );
}

function ValueRow({ field, value, onChange, error }: { field: ToolField; value: StepValue | undefined; onChange: (value: StepValue) => void; error?: string }) {
  const source = value?.source ?? "fixed";
  const sources = sourcesFor(field);
  return (
    <Grid min={240} style={{ alignItems: "start" }}>
      {source === "fixed" ? <FieldInput field={field} value={value?.text ?? ""} error={error} onChange={(text) => onChange({ source: "fixed", text })} />
        : source === "ai" ? (
          <Field label={field.name} hint="Tell the AI what to write, in your own words. It reads the email, and may not write links or addresses." error={error} required={field.required}>
            <Input value={value?.text ?? ""} maxLength={200} placeholder="what the person wants, in one sentence" onChange={(event) => onChange({ source: "ai", text: event.target.value })} />
          </Field>
        ) : (
          <Field label={field.name} hint={field.about.slice(0, 300) || undefined} error={error} required={field.required}><Input disabled value={`${SOURCE_LABEL[source]}, from each email`} /></Field>
        )}
      <Field label={`Where “${field.name}” comes from`}>
        <Select value={source} disabled={sources.length === 1} options={sources.map((entry) => ({ value: entry, label: SOURCE_LABEL[entry] }))} onChange={(event) => onChange({ source: event.target.value as ValueSource, ...(event.target.value === "fixed" || event.target.value === "ai" ? { text: "" } : {}) })} />
      </Field>
    </Grid>
  );
}
