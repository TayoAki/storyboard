"use client";

import type { PeopleFilter } from "@app/core";
import type { PeopleField } from "@app/core";
import { Field, Grid, Input, MultiSelect, NumberInput, Select } from "@/components/ui";
import { LEAD_CHOICES, OWES_CHOICES, TOUCH_CHOICES, touchOf, withTouch } from "./filter";

export type FilterChoices = { tags: { id: string; name: string }[]; companies: { id: string; name: string }[]; fields: Pick<PeopleField, "id" | "name" | "type" | "options">[] };

/** Every condition a segment or the list can use. Leaves out nothing that is set. */
export function PeopleFilters({ filter, onChange, choices, withText = true }: { filter: PeopleFilter; onChange: (filter: PeopleFilter) => void; choices: FilterChoices; withText?: boolean }) {
  const set = (patch: Partial<PeopleFilter>) => onChange({ ...filter, ...patch });
  const field = choices.fields.find((entry) => entry.id === filter.field?.id);
  const listed = field?.type === "choice" ? field.options : field?.type === "yes_no" ? ["yes", "no"] : null;
  const op = filter.field?.op ?? "is";
  return (
    <Grid min={200} gap={3}>
      {withText && <Field label="Name, address or company holds"><Input value={filter.q ?? ""} maxLength={200} onChange={(event) => set({ q: event.target.value || undefined })} /></Field>}
      <Field label="Waiting for a reply"><Select value={filter.owes ?? ""} options={OWES_CHOICES} onChange={(event) => set({ owes: (event.target.value || undefined) as PeopleFilter["owes"] })} /></Field>
      <Field label="Last in touch"><Select value={touchOf(filter)} options={TOUCH_CHOICES.some((choice) => choice.value === touchOf(filter)) ? TOUCH_CHOICES : [...TOUCH_CHOICES, { value: touchOf(filter), label: filter.quietDays ? `Not for ${filter.quietDays} days` : `In the last ${filter.activeDays} days` }]} onChange={(event) => onChange(withTouch(filter, event.target.value))} /></Field>
      {choices.tags.length > 0 && <Field label="Tagged with any of"><MultiSelect label="Tags" placeholder="Any tag" options={choices.tags.map((tag) => ({ value: tag.id, label: tag.name }))} value={filter.tags ?? []} onChange={(tags) => set({ tags: tags.length ? tags : undefined })} /></Field>}
      {choices.companies.length > 0 && <Field label="Company"><Select value={filter.companyId ?? ""} onChange={(event) => set({ companyId: event.target.value || undefined })} options={[{ value: "", label: "Any company" }, ...choices.companies.map((company) => ({ value: company.id, label: company.name }))]} /></Field>}
      <Field label="Leads"><Select value={filter.lead ?? ""} options={LEAD_CHOICES} onChange={(event) => set({ lead: (event.target.value || undefined) as PeopleFilter["lead"] })} /></Field>
      <Field label="At least this many emails"><NumberInput min={0} max={100000} value={filter.minEmails ?? 0} onChange={(event) => set({ minEmails: Number(event.target.value) || undefined })} /></Field>
      <Field label="How they were added"><Select value={filter.source ?? ""} onChange={(event) => set({ source: (event.target.value || undefined) as PeopleFilter["source"] })} options={[{ value: "", label: "Any way" }, { value: "mail", label: "From my mail" }, { value: "lead", label: "As a lead" }, { value: "import", label: "By an import" }, { value: "manual", label: "By hand" }]} /></Field>
      {choices.fields.length > 0 && (
        <Field label="One of my own fields">
          <Select value={filter.field?.id ?? ""} options={[{ value: "", label: "No condition" }, ...choices.fields.map((entry) => ({ value: entry.id, label: entry.name }))]} onChange={(event) => set({ field: event.target.value ? { id: event.target.value, op: "set" } : undefined })} />
        </Field>
      )}
      {filter.field && field && (
        <>
          <Field label={`“${field.name}”`}>
            <Select value={op} onChange={(event) => { const next = event.target.value as NonNullable<PeopleFilter["field"]>["op"]; set({ field: { id: field.id, op: next, ...(next === "is" || next === "contains" ? { value: filter.field?.value ?? listed?.[0] ?? "" } : {}) } }); }}
              options={[{ value: "set", label: "is filled in" }, { value: "empty", label: "is empty" }, { value: "is", label: "is exactly" }, ...(listed ? [] : [{ value: "contains", label: "contains" }])]} />
          </Field>
          {(op === "is" || op === "contains") && (
            <Field label="Value">
              {listed ? <Select value={filter.field.value ?? ""} options={listed.map((value) => ({ value, label: value }))} onChange={(event) => set({ field: { ...filter.field!, value: event.target.value } })} />
                : <Input value={filter.field.value ?? ""} onChange={(event) => set({ field: { ...filter.field!, value: event.target.value } })} />}
            </Field>
          )}
        </>
      )}
    </Grid>
  );
}
