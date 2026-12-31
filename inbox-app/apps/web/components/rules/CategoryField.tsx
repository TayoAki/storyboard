"use client";

import { Button, Field, MultiSelect, Row } from "@/components/ui";
import { useChoices, withSaved } from "./useChoices";

/** Picks sender categories for a rule's condition, from the user's own list. */
export function CategoryField({ value, onChange, error }: { value: string[]; onChange: (names: string[]) => void; error?: string }) {
  const loaded = useChoices("/api/rules/choices/categories");
  const options = withSaved(loaded, value, (name) => name);
  // Saved in another spelling, a name is still the same category.
  const chosen = value.map((name) => options.find((option) => option.value.toLowerCase() === name.toLowerCase())?.value ?? name);
  const empty = loaded.status === "ready" && loaded.choices.length === 0;
  return (
    <Row align="end" gap={2}>
      <Field
        label="Sender’s category"
        optional
        hint={empty ? "You have no categories yet. Make them on the Categories screen." : "The sender is in any one of these."}
        error={error ?? (loaded.status === "failed" ? `Your categories could not be loaded. ${loaded.error}` : undefined)}
      >
        <MultiSelect label="Categories" options={options} value={chosen} onChange={onChange} placeholder={loaded.status === "loading" ? "Loading…" : "Any category"} />
      </Field>
      {loaded.status === "failed" && <Button size="sm" onClick={loaded.reload}>Try again</Button>}
    </Row>
  );
}
