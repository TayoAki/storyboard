"use client";

import type { Company, FieldWithValue } from "@app/db";
import { useState } from "react";
import { Button, Dialog, Field, FormActions, Input, Row, Stack, Textarea, useConfirm, useDisclosure } from "@/components/ui";
import { FieldInputs, fieldDraft } from "./FieldInputs";
import { useSave } from "./useSave";

/** The button and dialog for adding a company, or changing one. */
export function CompanyDialog({ company, fields }: { company?: Company; fields: FieldWithValue[] }) {
  const dialog = useDisclosure();
  return (
    <>
      <Button icon={company ? "edit" : "plus"} variant={company ? "secondary" : "primary"} onClick={dialog.onOpen}>{company ? "Edit" : "Add a company"}</Button>
      <Dialog open={dialog.open} onClose={dialog.onClose} title={company ? "Edit company" : "Add a company"}><CompanyForm company={company} fields={fields} onDone={dialog.onClose} /></Dialog>
    </>
  );
}

function CompanyForm({ company, fields, onDone }: { company?: Company; fields: FieldWithValue[]; onDone: () => void }) {
  const { save, busy, problem } = useSave();
  const [name, setName] = useState(company?.name ?? "");
  const [domain, setDomain] = useState(company?.domain ?? "");
  const [about, setAbout] = useState(company?.about ?? "");
  const [values, setValues] = useState(fieldDraft(fields));
  const wrong = (field: string) => (problem?.field === field ? problem.message : undefined);
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const body = { name, domain: domain || null, about: about || null, fields: values };
      const saved = company ? await save(`/api/people/companies/${company.id}`, { method: "PUT", body, done: "Saved" }) : await save("/api/people/companies", { body, done: "Added", goTo: (data) => `/people/companies/${data.id}` });
      if (saved) onDone();
    }}>
      <Stack gap={4}>
        <Field label="Name" required error={wrong("name")}><Input value={name} maxLength={120} data-autofocus onChange={(event) => setName(event.target.value)} /></Field>
        <Field label="Domain" optional error={wrong("domain")} hint="People who write from this domain join the company."><Input value={domain} placeholder="acme.com" onChange={(event) => setDomain(event.target.value)} /></Field>
        <Field label="About" optional><Textarea rows={3} value={about} maxLength={2000} onChange={(event) => setAbout(event.target.value)} /></Field>
        <FieldInputs fields={fields} values={values} onChange={setValues} problem={problem} />
        <FormActions error={problem && !["name", "domain"].includes(problem.field ?? "") ? problem.message : null}><Button type="submit" variant="primary" loading={busy}>Save</Button><Button onClick={onDone}>Cancel</Button></FormActions>
      </Stack>
    </form>
  );
}

export function DeleteCompany({ id, name, people }: { id: string; name: string; people: number }) {
  const confirm = useConfirm();
  const { save, busy } = useSave();
  return (
    <Row>
      <Button icon="trash" loading={busy} onClick={async () => {
        if (await confirm({ title: `Delete ${name}?`, message: `${people > 0 ? "Its people stay, without a company. " : ""}New mail from its domain does not make it again.`, confirmLabel: "Delete", danger: true })) await save(`/api/people/companies/${id}`, { method: "DELETE", done: "Deleted", goTo: "/people/companies", toastErrors: true });
      }}>Delete</Button>
    </Row>
  );
}
