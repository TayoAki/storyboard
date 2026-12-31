"use client";

import { Checkbox, Field, Grid, Input, Row, Select, Stack, TagInput } from "@/components/ui";
import type { FieldErrors, SearchDraft } from "./search-draft";

const PLACES = [
  { value: "all", label: "All mail" }, { value: "inbox", label: "Inbox" }, { value: "archived", label: "Archived" },
  { value: "sent", label: "Sent" }, { value: "drafts", label: "Drafts" }, { value: "starred", label: "Starred" },
];
type Props = {
  draft: SearchDraft;
  onChange: (draft: SearchDraft) => void;
  errors: FieldErrors | null;
  labels: string[];
  /** An inbox tab always looks in the inbox, and holds only conditions on who, what and how big. */
  forTab?: boolean;
};

/** The conditions of a search, used by the search page, saved searches and inbox tabs alike. */
export function SearchFieldsEditor({ draft, onChange, errors, labels, forTab }: Props) {
  const set = <Name extends keyof SearchDraft>(name: Name, value: SearchDraft[Name]) => onChange({ ...draft, [name]: value });
  const names = labels.includes(draft.label) || !draft.label ? labels : [draft.label, ...labels];
  return (
    <Stack gap={4}>
      <Grid min={240} gap={4} style={{ alignItems: "start" }}>
        {!forTab && <Field label="Words" hint="Anywhere in the email" error={errors?.q}><Input value={draft.q} maxLength={200} onChange={(event) => set("q", event.target.value)} /></Field>}
        <Field label="Subject has" error={errors?.subject}><Input value={draft.subject} maxLength={200} onChange={(event) => set("subject", event.target.value)} /></Field>
        <Field label="From" hint="Names, addresses or companies. One is enough." error={errors?.from}><TagInput value={draft.from} onChange={(value) => set("from", value)} placeholder="dana or acme.test" /></Field>
        <Field label="To" error={errors?.to}><TagInput value={draft.to} onChange={(value) => set("to", value)} /></Field>
        {!forTab && <Field label="Look in" error={errors?.view}><Select value={draft.view} onChange={(event) => set("view", event.target.value as SearchDraft["view"])} options={PLACES} /></Field>}
        <Field label="Label" error={errors?.label}><Select value={draft.label} onChange={(event) => set("label", event.target.value)} placeholder="Any" options={names.map((name) => ({ value: name, label: name }))} /></Field>
        {!forTab && <Field label="From this day" error={errors?.after}><Input type="date" value={draft.after} onChange={(event) => set("after", event.target.value)} /></Field>}
        {!forTab && <Field label="Up to this day" error={errors?.before}><Input type="date" value={draft.before} onChange={(event) => set("before", event.target.value)} /></Field>}
        <Field label="At least this big (MB)" error={errors?.minMb}><Input type="number" min={0.1} max={100} step={0.1} value={draft.minMb} onChange={(event) => set("minMb", event.target.value)} /></Field>
      </Grid>
      <Row gap={4}>
        <Checkbox label="With files" checked={draft.files} onChange={(event) => set("files", event.target.checked)} />
        <Checkbox label="Unread" checked={draft.unread} onChange={(event) => set("unread", event.target.checked)} />
        <Checkbox label="Starred" checked={draft.starred} onChange={(event) => set("starred", event.target.checked)} />
      </Row>
    </Stack>
  );
}
