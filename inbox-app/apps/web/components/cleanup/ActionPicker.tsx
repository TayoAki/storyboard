"use client";

import type { CleanupAction } from "@app/core";
import { useId, useState } from "react";
import { Combobox, Field, RadioGroup, Stack } from "@/components/ui";

export const DEFAULT_LABEL = "Cleaned up";
/** False while "archive and label" is chosen without a label. */
export const actionComplete = (action: CleanupAction) => action.kind !== "archive_label" || action.label.trim().length > 0;

/** What a cleanup does with the conversations it finds. There are three choices, and deleting is not one. */
export function ActionPicker({ value, onChange, labels }: { value: CleanupAction; onChange: (next: CleanupAction) => void; labels: string[] }) {
  const name = useId();
  const [label, setLabel] = useState(value.kind === "archive_label" ? value.label : DEFAULT_LABEL);
  return (
    <Stack gap={4}>
      <RadioGroup
        label="What to do with them"
        name={name}
        value={value.kind}
        onChange={(kind) => onChange(kind === "archive_label" ? { kind, label: label.trim() } : { kind: kind as "archive" | "mark_read" })}
        options={[
          { value: "archive", label: "Archive", hint: "Out of the inbox, still in your mailbox and in search." },
          { value: "archive_label", label: "Archive and label", hint: "The same, with a label so they are easy to find again." },
          { value: "mark_read", label: "Mark as read", hint: "They stay where they are." },
        ]}
      />
      {value.kind === "archive_label" && (
        <Field label="Label to add" error={value.label.trim() ? undefined : "Enter the label to add."}>
          <Combobox
            allowCustom
            options={labels.map((item) => ({ value: item, label: item }))}
            value={value.label}
            onChange={(next) => {
              setLabel(next);
              onChange({ kind: "archive_label", label: next.trim() });
            }}
            placeholder={DEFAULT_LABEL}
          />
        </Field>
      )}
    </Stack>
  );
}
