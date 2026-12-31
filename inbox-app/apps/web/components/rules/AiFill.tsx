"use client";

import { canLimit, fieldKind, hasParts, MAX_VALUE, NEW_NAMES_PER_DAY } from "@app/core";
import { useState } from "react";
import { Alert, Button, Field, Input, MultiSelect, Row, Stack, TagInput } from "@/components/ui";
import { useChoices, withSaved } from "./useChoices";

const EXAMPLE: Record<string, string> = {
  label: "the client’s company name", folder: "the project this is about", note: "one line saying what this email is about", guidance: "what the sender asks for",
};
const CATEGORY_PART = "{{the category that fits this sender best}}";

type Props = {
  type: string;
  param: string;
  /** The text of the field, "" when it is empty. */
  value: string;
  onChange: (value: string) => void;
  allowed: string[];
  onAllowed: (values: string[]) => void;
  /** A label is added as a new one instead of changing the text. */
  adds?: boolean;
};

/**
 * Lets the AI write part of a field for each email: a way to add a "{{…}}"
 * part, and, once there is one, what it may do and the list it can be held to.
 */
export function AiFill({ type, param, value, onChange, allowed, onAllowed, adds }: Props) {
  const kind = fieldKind(type, param);
  const [open, setOpen] = useState(false);
  const [what, setWhat] = useState("");
  const [before, setBefore] = useState("");
  if (!kind) return null;

  if (!adds && hasParts(value)) {
    const names = kind === "label" || kind === "folder";
    return (
      <Stack gap={2}>
        <Alert tone="info" title="The AI writes the part in {{ }} for each email">
          {names && `At most ${MAX_VALUE[kind]} characters, never a link or an address. The AI can bring at most ${NEW_NAMES_PER_DAY} new names a day into your mailbox. `}
          {kind === "category" && "Only one of your own categories. "}
          {kind === "note" && "The forward then always waits for your approval, where you can change the note. "}
          {kind === "guidance" && "It only guides the draft, which you read before it is sent. "}
          When the email does not show it, this one step is skipped and the rest still runs.
        </Alert>
        {names && (
          <Field label="Allowed values" optional hint="The AI must choose one of these, or nothing is done. Leave empty to let it write any name.">
            <TagInput value={allowed} onChange={onAllowed} placeholder="Acme" max={50} />
          </Field>
        )}
        {kind === "category" && <CategoryLimit value={allowed} onChange={onAllowed} />}
        {kind === "category" && <Row><Button size="sm" variant="ghost" onClick={() => onChange("")}>Choose one category myself</Button></Row>}
      </Stack>
    );
  }

  if (kind === "category") return <Row><Button size="sm" variant="ghost" icon="zap" onClick={() => onChange(CATEGORY_PART)}>Let the AI choose the category</Button></Row>;
  if (!open) return <Row><Button size="sm" variant="ghost" icon="zap" onClick={() => { setBefore(adds ? "" : value.slice(0, 20)); setOpen(true); }}>{adds ? "Add a label the AI writes" : "Let the AI write part of this"}</Button></Row>;

  const name = canLimit(kind);
  const add = () => {
    const part = `{{${what.replace(/[{}]/g, "").trim()}}}`;
    onChange(name ? `${before.replace(/[{},|]/g, "").trimStart()}${part}` : `${value.trimEnd()}${value.trim() ? " " : ""}${part}`);
    setOpen(false);
    setWhat("");
    setBefore("");
  };
  return (
    <Stack gap={2} role="group" aria-label="A part the AI writes" style={{ borderLeft: "3px solid var(--line)", paddingLeft: "var(--s-3)" }}>
      <Field label="What should the AI write?" hint="It looks for this in each email.">
        <Input value={what} maxLength={200} placeholder={EXAMPLE[kind]} onChange={(event) => setWhat(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (what.trim()) add(); } }} />
      </Field>
      {name && (
        <Field label="Text before it" optional hint="The same every time, for example “Clients/”.">
          <Input value={before} maxLength={20} onChange={(event) => setBefore(event.target.value)} />
        </Field>
      )}
      <Row gap={2}>
        <Button size="sm" variant="primary" disabled={!what.trim()} onClick={add}>Add</Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </Row>
    </Stack>
  );
}

function CategoryLimit({ value, onChange }: { value: string[]; onChange: (names: string[]) => void }) {
  const loaded = useChoices("/api/rules/choices/categories");
  return (
    <Field label="Allowed categories" optional hint="The AI must choose one of these. Leave empty to allow all of yours." error={loaded.status === "failed" ? `Your categories could not be loaded. ${loaded.error}` : undefined}>
      <MultiSelect label="Allowed categories" options={withSaved(loaded, value, (name) => name)} value={value} onChange={onChange} placeholder={loaded.status === "loading" ? "Loading…" : "All my categories"} />
    </Field>
  );
}
