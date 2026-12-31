"use client";

import { checkEdit, render } from "@app/core";
import type { ReviewItem } from "@app/db";
import { useState } from "react";
import { Button, Dialog, Field, Input, Select, Stack, Textarea } from "@/components/ui";
import { editableFill } from "@/components/activity/shared";
import { useChoices } from "@/components/rules/useChoices";
import { showParts } from "@/lib/labels";
import type { Edit } from "./preview";

const LABEL: Record<string, string> = { label: "Label", folder: "Folder", category: "Category", note: "Note above the email" };

/** Change what the AI wrote into a label, folder, category or note. The rule's own limits hold here too, and the server checks them again. */
export function EditFilledDialog(props: { item: ReviewItem; edit?: Edit; from: string; onClose: () => void; onSave: (edit: Edit | undefined) => void }) {
  const field = editableFill(props.item)!;
  const original = props.item.params[field.param] ?? "";
  const [value, setValue] = useState(props.edit?.value ?? original);
  const categories = useChoices(field.kind === "category" ? "/api/rules/choices/categories" : undefined);
  const names = categories.status === "ready" ? categories.choices.map((choice) => choice.value) : [];
  const choices =
    field.kind === "category" ? names.filter((name) => !field.allowed || field.allowed.some((allowed) => allowed.toLowerCase() === name.toLowerCase()))
      : field.allowed?.map((allowed) => render(field.template, [allowed]));
  const checked = checkEdit(field, value, field.kind === "category" ? (names.length ? names : [original]) : []);
  const label = LABEL[field.kind] ?? "Text";

  return (
    <Dialog
      open
      onClose={props.onClose}
      title="Change what the AI wrote"
      description="Your change is kept on this screen until you approve."
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <Button variant="primary" disabled={!checked.ok} onClick={() => props.onSave(checked.ok && checked.value !== original ? { value: checked.value } : undefined)}>Keep changes</Button>
        </>
      }
    >
      <Stack gap={4}>
        <span className="ui-muted">The rule says: “{showParts(field.template)}”.</span>
        <Field label={label} error={checked.ok ? undefined : checked.problem} hint={choices ? "Only the values this rule allows." : undefined}>
          {choices ? (
            <Select value={value} options={[...new Set([value, ...choices])].map((choice) => ({ value: choice, label: choice }))} data-autofocus onChange={(event) => setValue(event.target.value)} />
          ) : field.kind === "note" ? (
            <Textarea rows={5} value={value} maxLength={1000} data-autofocus onChange={(event) => setValue(event.target.value)} />
          ) : (
            <Input value={value} maxLength={60} data-autofocus onChange={(event) => setValue(event.target.value)} />
          )}
        </Field>
      </Stack>
    </Dialog>
  );
}
