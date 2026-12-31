"use client";

import type { ToolField } from "@app/core";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, FormActions, Stack, useApi } from "@/components/ui";
import { FieldInput } from "./FieldInput";

/** Fill in a call by hand. The next screen shows exactly what would be sent. */
export function TryForm({ toolId, fields }: { toolId: string; fields: ToolField[] }) {
  const api = useApi();
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        setTried(true);
        if (fields.some((field) => field.required && !values[field.name])) return;
        const result = await api.run<{ id: string }>(`/api/tools/definitions/${toolId}/try`, { body: { values: Object.fromEntries(Object.entries(values).filter(([, value]) => value)) } });
        if (result.ok) router.push(`/tools/calls/${result.data.id}`);
      }}
    >
      <Stack gap={4}>
        {fields.length === 0 && <span className="ui-muted">This tool needs no values.</span>}
        {fields.map((field) => <FieldInput key={field.name} field={field} value={values[field.name] ?? ""} onChange={(value) => setValues((now) => ({ ...now, [field.name]: value }))} error={tried && field.required && !values[field.name] ? "The tool needs this." : undefined} />)}
        <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy} iconEnd="arrow-right">Look at what would be sent</Button></FormActions>
      </Stack>
    </form>
  );
}
