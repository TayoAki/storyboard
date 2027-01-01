"use client";

import type { SetupField } from "@app/db";
import { useState } from "react";
import { Button, Field, FormActions, Input, Stack, useApi, useToast } from "@/components/ui";

/** The details of an app that the operator registered with a service. */
export function SetupForm({ slug, name, fields }: { slug: string; name: string; fields: SetupField[] }) {
  const api = useApi();
  const toast = useToast();
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries(fields.map((field) => [field.name, field.preset])));
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const result = await api.run(`/api/admin/apps/${encodeURIComponent(slug)}`, { body: { credentials: values } });
      if (!result.ok) return;
      setValues(Object.fromEntries(fields.map((field) => [field.name, field.secret ? "" : values[field.name] ?? ""])));
      toast.success(`People can connect ${name} now`);
    }}>
      <Stack gap={4}>
        {fields.map((field) => <Field key={field.name} label={field.label} hint={field.about} required={field.required}><Input type={field.secret ? "password" : "text"} autoComplete="off" spellCheck={false} value={values[field.name] ?? ""} onChange={(event) => setValues((now) => ({ ...now, [field.name]: event.target.value }))} /></Field>)}
        <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>Save</Button></FormActions>
      </Stack>
    </form>
  );
}
