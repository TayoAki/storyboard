"use client";

import type { FieldWithValue } from "@app/db";
import { Field, Grid, Input, Select } from "@/components/ui";

export type FieldDraft = Record<string, string>;
export const fieldDraft = (fields: FieldWithValue[]): FieldDraft => Object.fromEntries(fields.map((field) => [field.id, field.value ?? ""]));

/** The user's own fields, each with the control that suits what it holds. */
export function FieldInputs({ fields, values, onChange, problem }: { fields: FieldWithValue[]; values: FieldDraft; onChange: (values: FieldDraft) => void; /** The field the server refused, and why. */ problem?: { field?: string; message: string } | null }) {
  if (fields.length === 0) return null;
  return (
    <Grid>
      {fields.map((field) => {
        const set = (value: string) => onChange({ ...values, [field.id]: value });
        const value = values[field.id] ?? "";
        return (
          <Field key={field.id} label={field.name} error={problem?.field === `field:${field.id}` ? problem.message : undefined}>
            {field.type === "choice" || field.type === "yes_no" ? (
              <Select value={value} onChange={(event) => set(event.target.value)} options={[{ value: "", label: "Not set" }, ...(field.type === "yes_no" ? [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }] : field.options.map((option) => ({ value: option, label: option })))]} />
            ) : (
              <Input type={field.type === "date" ? "date" : "text"} inputMode={field.type === "number" ? "decimal" : undefined} value={value} maxLength={500} onChange={(event) => set(event.target.value)} />
            )}
          </Field>
        );
      })}
    </Grid>
  );
}
