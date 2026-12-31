"use client";

import type { FieldOwner, FieldType, PeopleField } from "@app/core";
import { useState } from "react";
import { Button, Card, Dialog, EmptyState, Field, FormActions, Grow, Input, Row, Select, Stack, TagInput, useConfirm } from "@/components/ui";
import { plural } from "./format";
import { useSave } from "./useSave";

type Listed = PeopleField & { used: number };
const TYPES: Record<FieldType, string> = { text: "Text", number: "Number", date: "Date", choice: "One of a list", yes_no: "Yes or no" };
const OWNERS: [FieldOwner, string, string][] = [["contact", "About people", "Shown on every person, in filters, imports and exports."], ["company", "About companies", "Shown on every company."], ["lead", "About leads", "Shown on every lead."]];

export function FieldManager({ fields }: { fields: Listed[] }) {
  const [open, setOpen] = useState<{ owner: FieldOwner; field: Listed | null } | null>(null);
  const confirm = useConfirm();
  const { save } = useSave();
  return (
    <Stack gap={5}>
      {OWNERS.map(([owner, title, description]) => {
        const mine = fields.filter((field) => field.appliesTo === owner);
        return (
          <Card key={owner} title={title} description={description} actions={<Button size="sm" icon="plus" onClick={() => setOpen({ owner, field: null })}>Add a field</Button>}>
            {mine.length === 0 ? <EmptyState compact icon="list" title="No fields of your own" /> : (
              <Stack gap={3} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {mine.map((field) => (
                  <li key={field.id}>
                    <Row gap={3}>
                      <Grow style={{ flexBasis: 220 }}><strong>{field.name}</strong><div className="ui-muted">{TYPES[field.type]}{field.options.length ? `: ${field.options.join(", ")}` : ""} · filled in {plural(field.used, "time")}</div></Grow>
                      <Row gap={1}>
                        <Button size="sm" variant="ghost" onClick={() => setOpen({ owner, field })}>Edit</Button>
                        <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: `Delete “${field.name}”?`, message: field.used > 0 ? `What was filled in ${plural(field.used, "time")} is deleted with it. This cannot be undone.` : undefined, confirmLabel: "Delete", danger: true })) await save(`/api/people/fields/${field.id}`, { method: "DELETE", done: "Field deleted", toastErrors: true }); }}>Delete</Button>
                      </Row>
                    </Row>
                  </li>
                ))}
              </Stack>
            )}
          </Card>
        );
      })}
      <Dialog open={open !== null} onClose={() => setOpen(null)} title={open?.field ? "Edit field" : "New field"}>{open && <FieldForm owner={open.owner} field={open.field} onDone={() => setOpen(null)} />}</Dialog>
    </Stack>
  );
}

function FieldForm({ owner, field, onDone }: { owner: FieldOwner; field: Listed | null; onDone: () => void }) {
  const { save, busy, problem } = useSave();
  const [name, setName] = useState(field?.name ?? "");
  const [type, setType] = useState<FieldType>(field?.type ?? "text");
  const [options, setOptions] = useState(field?.options ?? []);
  const wrong = (key: string) => (problem?.field === key ? problem.message : undefined);
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const body = { name, ...(type === "choice" ? { options } : {}), ...(field ? {} : { type, appliesTo: owner }) };
      if (await save(field ? `/api/people/fields/${field.id}` : "/api/people/fields", { method: field ? "PATCH" : "POST", body, done: "Saved" })) onDone();
    }}>
      <Stack gap={4}>
        <Field label="Name" error={wrong("name")}><Input value={name} maxLength={60} data-autofocus onChange={(event) => setName(event.target.value)} /></Field>
        {field ? <p className="ui-muted" style={{ margin: 0 }}>Holds: {TYPES[type].toLowerCase()}. This cannot change, because what is filled in would no longer fit.</p>
          : <Field label="What it holds"><Select value={type} onChange={(event) => setType(event.target.value as FieldType)} options={Object.entries(TYPES).map(([value, label]) => ({ value, label }))} /></Field>}
        {type === "choice" && <Field label="The choices" hint="Press Enter after each." error={wrong("options")}><TagInput value={options} onChange={setOptions} max={30} /></Field>}
        <FormActions error={problem && !problem.field ? problem.message : null}><Button type="submit" variant="primary" loading={busy} disabled={!name.trim()}>Save</Button><Button onClick={onDone}>Cancel</Button></FormActions>
      </Stack>
    </form>
  );
}
