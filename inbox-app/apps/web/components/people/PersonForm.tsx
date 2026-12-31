"use client";

import type { FieldWithValue, Person } from "@app/db";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Card, Combobox, Field, FormActions, Grid, Input, RadioGroup, Stack, TagInput } from "@/components/ui";
import { FieldInputs, fieldDraft } from "./FieldInputs";
import { useSave } from "./useSave";

/** Add a person, or change one. The first address, or the one marked, is where they are written to. */
export function PersonForm({ person, companies, fields }: { person?: Person; companies: { id: string; name: string }[]; fields: FieldWithValue[] }) {
  const router = useRouter();
  const { save, busy, problem } = useSave();
  const [name, setName] = useState(person?.name ?? "");
  const [emails, setEmails] = useState(person?.emails ?? []);
  const [primary, setPrimary] = useState(person?.email ?? "");
  const [company, setCompany] = useState(person?.companyId ?? "");
  const [jobTitle, setJobTitle] = useState(person?.jobTitle ?? "");
  const [phone, setPhone] = useState(person?.phone ?? "");
  const [values, setValues] = useState(fieldDraft(fields));
  const known = companies.some((entry) => entry.id === company);
  const wrong = (field: string) => (problem?.field === field ? problem.message : undefined);
  const main = emails.includes(primary) ? primary : emails[0];

  return (
    <Card>
      <form onSubmit={(event) => {
        event.preventDefault();
        void save(person ? `/api/people/${person.id}` : "/api/people", {
          method: person ? "PUT" : "POST", done: person ? "Saved" : "Added", goTo: (data) => `/people/${person?.id ?? data.id}`,
          body: { name, emails, primary: main, ...(known ? { companyId: company } : company.trim() ? { companyName: company } : person ? { companyId: null } : {}), jobTitle, phone, fields: values },
        });
      }}>
        <Stack gap={4}>
          <Grid>
            <Field label="Name" error={wrong("name")}><Input value={name} maxLength={120} autoComplete="off" onChange={(event) => setName(event.target.value)} /></Field>
            <Field label="Job title" optional><Input value={jobTitle} maxLength={120} onChange={(event) => setJobTitle(event.target.value)} /></Field>
          </Grid>
          <Field label="Email addresses" required error={wrong("emails")} hint="Press Enter after each. Mail with any of them counts as this person."><TagInput value={emails} onChange={setEmails} max={10} placeholder="name@example.com" validate={(entry) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry) ? null : "That is not an email address.")} /></Field>
          {emails.length > 1 && <RadioGroup label="Main address" name="primary" inline value={main ?? ""} onChange={setPrimary} options={emails.map((email) => ({ value: email, label: email }))} />}
          <Grid>
            <Field label="Company" optional error={wrong("company")} hint={person ? "Choose one, or type a new name." : "Leave empty to find it by their address."}><Combobox allowCustom options={companies.map((entry) => ({ value: entry.id, label: entry.name }))} value={company} onChange={setCompany} placeholder="Find or name a company" /></Field>
            <Field label="Phone" optional><Input type="tel" value={phone} maxLength={40} onChange={(event) => setPhone(event.target.value)} /></Field>
          </Grid>
          <FieldInputs fields={fields} values={values} onChange={setValues} problem={problem} />
          <FormActions error={problem && !["name", "emails", "company"].includes(problem.field ?? "") ? problem.message : null}>
            <Button type="submit" variant="primary" loading={busy}>{person ? "Save" : "Add person"}</Button>
            <Button onClick={() => router.back()}>Cancel</Button>
          </FormActions>
        </Stack>
      </form>
    </Card>
  );
}
