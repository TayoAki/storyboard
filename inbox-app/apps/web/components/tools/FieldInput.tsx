"use client";

import type { ToolField } from "@app/core";
import { Field, Input, Select, Textarea } from "@/components/ui";

/** One value for a tool, by its kind. The hint is the server's own description, shown as text. */
export function FieldInput({ field, value, onChange, error }: { field: ToolField; value: string; onChange: (value: string) => void; error?: string }) {
  const hint = field.about.slice(0, 300) || (field.type === "json" ? "A list or an object, written as JSON." : undefined);
  const choices = field.type === "yesno" ? [{ value: "true", label: "Yes" }, { value: "false", label: "No" }] : field.choices?.map((choice) => ({ value: choice, label: choice }));
  return (
    <Field label={field.name} hint={hint} required={field.required} optional={!field.required} error={error}>
      {choices ? <Select value={value} options={choices} placeholder={field.required ? "Choose…" : "Leave out"} onChange={(event) => onChange(event.target.value)} />
        : field.type === "text" ? <Textarea rows={field.maxLength && field.maxLength <= 200 ? 1 : 2} value={value} maxLength={field.maxLength} onChange={(event) => onChange(event.target.value)} />
        : field.type === "json" ? <Textarea rows={3} value={value} spellCheck={false} placeholder={'["one", "two"]'} onChange={(event) => onChange(event.target.value)} />
        : <Input inputMode="decimal" value={value} onChange={(event) => onChange(event.target.value)} />}
    </Field>
  );
}
