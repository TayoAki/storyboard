"use client";

import { isBlankSearch, type SearchFields } from "@app/core";
import { useState, type FormEvent } from "react";
import { Button, Card, Field, FormActions, Input, LinkButton, Stack, useConfirm } from "@/components/ui";
import { draftOf, readDraft, type FieldErrors } from "./search-draft";
import { SearchFieldsEditor } from "./SearchFieldsEditor";
import { useSave } from "./useSave";

const KINDS = {
  tab: { api: "/api/mail/tabs", list: "/mail/tabs", word: "tab", hint: "Shown above the inbox. Keep it short.", removed: "Its conversations stay in the inbox and move to “Everything else”." },
  search: { api: "/api/mail/searches", list: "/mail/searches", word: "search", hint: undefined, removed: "No email is touched." },
} as const;

/** Make or change an inbox tab or a saved search: a name and the conditions. */
export function NamedSearchForm({ kind, id, name: startName, search, labels }: { kind: keyof typeof KINDS; id?: string; name?: string; search?: SearchFields; labels: string[] }) {
  const { api, list, word, hint, removed } = KINDS[kind];
  const confirm = useConfirm();
  const { save, busy, problem, setProblem } = useSave();
  const [name, setName] = useState(startName ?? "");
  const [draft, setDraft] = useState(() => draftOf(search ?? {}, kind === "tab" ? "inbox" : "all"));
  const [errors, setErrors] = useState<FieldErrors | null>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const read = readDraft(draft);
    setErrors(read.errors);
    if (read.errors) return;
    if (isBlankSearch(read.fields)) return setProblem("Add at least one condition.");
    const { view: _view, ...rest } = read.fields;
    void save(id ? `${api}/${encodeURIComponent(id)}` : api, { method: id ? "PUT" : "POST", body: { name, search: kind === "tab" ? rest : read.fields } }, { done: id ? "Saved" : `Added the ${word} “${name.trim()}”`, go: list });
  };
  const remove = async () => {
    if (!(await confirm({ title: `Delete the ${word} “${startName}”?`, message: removed, confirmLabel: "Delete", danger: true }))) return;
    void save(`${api}/${encodeURIComponent(id!)}`, { method: "DELETE" }, { done: "Deleted", go: list });
  };
  return (
    <Card>
      <form onSubmit={submit}>
        <Stack gap={4}>
          <Field label="Name" required hint={hint}><Input value={name} maxLength={kind === "tab" ? 40 : 60} required onChange={(event) => setName(event.target.value)} /></Field>
          <SearchFieldsEditor draft={draft} onChange={(next) => { setDraft(next); setErrors(null); setProblem(null); }} errors={errors} labels={labels} forTab={kind === "tab"} />
          <FormActions error={errors ? "Check the fields marked above." : problem}>
            <Button type="submit" variant="primary" loading={busy}>{id ? "Save" : `Add the ${word}`}</Button>
            <LinkButton href={list}>Cancel</LinkButton>
            {id && <Button variant="danger" icon="trash" disabled={busy} onClick={() => void remove()}>Delete</Button>}
          </FormActions>
        </Stack>
      </form>
    </Card>
  );
}
