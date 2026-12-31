"use client";

import type { FieldWithValue, Lead360 } from "@app/db";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Combobox, Field, FormActions, Grid, Input, Select, Stack } from "@/components/ui";
import { FieldInputs, fieldDraft } from "@/components/people/FieldInputs";
import { useSave } from "@/components/people/useSave";

type Choice = { id: string; name: string };
export type LeadFormProps = {
  lead?: Lead360; /** A new lead for somebody known. */ person?: { id: string; name: string | null; email: string }; owners: Choice[]; sources: string[]; stages: Choice[]; fields: FieldWithValue[]; me: string | null; currency: string; onDone?: () => void;
};

/** Add a lead, or change one. */
export function LeadForm({ lead, person, owners, sources, stages, fields, me, currency, onDone }: LeadFormProps) {
  const router = useRouter();
  const { save, busy, problem } = useSave();
  const [values, setValues] = useState({
    title: lead?.title ?? "", email: "", name: "", company: "", stageId: stages[0]?.id ?? "", value: lead?.valueCents == null ? "" : String(lead.valueCents / 100), currency: lead?.currency ?? currency, ownerId: lead ? (lead.ownerId ?? "") : (me ?? ""),
    source: lead?.source ?? "", nextStep: lead?.nextStep ?? "", nextStepOn: lead?.nextStepOn ?? "",
  });
  const [own, setOwn] = useState(fieldDraft(fields));
  const set = (patch: Partial<typeof values>) => setValues((now) => ({ ...now, ...patch }));
  const wrong = (field: string) => (problem?.field === field ? problem.message : undefined);
  const inline = ["title", "email", "value", "currency", "source", "nextStepOn", "ownerId", "stageId"];
  const amount = values.value.trim() === "" ? null : Number(values.value.replace(/[\s,]/g, ""));
  const badAmount = amount !== null && !Number.isFinite(amount);

  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      if (badAmount) return;
      const shared = { title: values.title, value: amount, currency: values.currency.toUpperCase(), ownerId: values.ownerId || null, ...(values.source.trim() ? { source: values.source } : {}), nextStep: values.nextStep || null, nextStepOn: values.nextStepOn || null, fields: own };
      const saved = lead
        ? await save(`/api/leads/${lead.id}`, { method: "PATCH", body: shared, done: "Saved" })
        : await save("/api/leads", { body: { ...shared, title: values.title || undefined, stageId: values.stageId || undefined, ...(person ? { contactId: person.id } : { email: values.email, name: values.name || null, company: values.company || null }) }, done: "Lead added", goTo: (data) => `/leads/${data.id}` });
      if (saved) onDone?.();
    }}>
      <Stack gap={4}>
        {!lead && !person && (
          <Grid>
            <Field label="Their email address" required error={wrong("email")}><Input type="email" value={values.email} data-autofocus onChange={(event) => set({ email: event.target.value })} /></Field>
            <Field label="Their name" optional><Input value={values.name} maxLength={120} onChange={(event) => set({ name: event.target.value })} /></Field>
            <Field label="Their company" optional><Input value={values.company} maxLength={120} onChange={(event) => set({ company: event.target.value })} /></Field>
          </Grid>
        )}
        <Field label="What it is about" required={Boolean(lead)} optional={!lead} error={wrong("title")} hint={lead ? undefined : "Left empty, it gets the name of the company or person."}><Input value={values.title} maxLength={160} onChange={(event) => set({ title: event.target.value })} /></Field>
        <Grid min={160}>
          <Field label="Value" optional error={badAmount ? "Enter a number." : wrong("value")}><Input inputMode="decimal" value={values.value} onChange={(event) => set({ value: event.target.value })} /></Field>
          <Field label="Currency" error={wrong("currency")}><Input value={values.currency} maxLength={3} onChange={(event) => set({ currency: event.target.value.toUpperCase() })} /></Field>
          {!lead && <Field label="Stage" error={wrong("stageId")}><Select value={values.stageId} options={stages.map((stage) => ({ value: stage.id, label: stage.name }))} onChange={(event) => set({ stageId: event.target.value })} /></Field>}
          <Field label="Owner" error={wrong("ownerId")}><Select value={values.ownerId} options={[{ value: "", label: "Nobody yet" }, ...owners.map((owner) => ({ value: owner.id, label: owner.name }))]} onChange={(event) => set({ ownerId: event.target.value })} /></Field>
          <Field label="Where it came from" error={wrong("source")}><Combobox allowCustom options={sources.map((source) => ({ value: source, label: source }))} value={values.source} onChange={(source) => set({ source })} placeholder="Trade fair, website…" /></Field>
        </Grid>
        <Grid min={200}>
          <Field label="Next step" optional><Input value={values.nextStep} maxLength={200} placeholder="Send the offer" onChange={(event) => set({ nextStep: event.target.value })} /></Field>
          <Field label="On" optional error={wrong("nextStepOn")}><Input type="date" value={values.nextStepOn} onChange={(event) => set({ nextStepOn: event.target.value })} /></Field>
        </Grid>
        <FieldInputs fields={fields} values={own} onChange={setOwn} problem={problem} />
        <FormActions error={problem && !inline.includes(problem.field ?? "") ? problem.message : null}><Button type="submit" variant="primary" loading={busy}>{lead ? "Save" : "Add lead"}</Button><Button onClick={() => (onDone ? onDone() : router.back())}>Cancel</Button></FormActions>
      </Stack>
    </form>
  );
}
