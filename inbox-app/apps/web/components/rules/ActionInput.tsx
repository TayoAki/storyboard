"use client";

import { Button, Field, Input, MultiSelect, Row, Select, Textarea } from "@/components/ui";
import { splitList } from "@/lib/rule-schema";
import type { ActionInput as InputSpec } from "./action-fields";
import { useChoices, withSaved } from "./useChoices";

type Props = { spec: InputSpec; value: string; onChange: (value: string) => void; error?: string };

/** The control for an action's one parameter, drawn from its entry in action-fields.ts. */
export function ActionInput({ spec, value, onChange, error }: Props) {
  if (spec.kind === "choice") return <ChoiceInput spec={spec} value={value} onChange={onChange} error={error} />;
  if (spec.kind === "choices") return <ChoicesInput spec={spec} value={value} onChange={onChange} error={error} />;
  return (
    <Field label={spec.label} hint={spec.hint} required={spec.required} optional={!spec.required} error={error}>
      {spec.kind === "longtext" ? (
        <Textarea rows={3} value={value} maxLength={spec.maxLength} placeholder={spec.placeholder} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <Input type={spec.kind === "email" ? "email" : "text"} autoComplete="off" value={value} maxLength={spec.maxLength} placeholder={spec.placeholder} onChange={(event) => onChange(event.target.value)} />
      )}
    </Field>
  );
}

function ChoicesInput({ spec, value, onChange, error }: Props) {
  const loaded = useChoices(spec.choicesFrom, spec.choicesKey);
  const chosen = splitList(value);
  // An id means nothing to a reader.
  const options = withSaved(loaded, chosen, () => "A chosen file");
  return (
    <Row align="end" gap={2}>
      <Field label={spec.label} hint={loaded.status === "ready" && loaded.choices.length === 0 ? "You have no files yet. Add them on the Files screen." : spec.hint} required={spec.required} error={error ?? (loaded.status === "failed" ? `The choices could not be loaded. ${loaded.error}` : undefined)}>
        <MultiSelect label={spec.label} options={options} value={chosen} onChange={(next) => onChange(next.join(", "))} placeholder={loaded.status === "loading" ? "Loading…" : "Choose…"} />
      </Field>
      {loaded.status === "failed" && <Button size="sm" onClick={loaded.reload}>Try again</Button>}
    </Row>
  );
}

function ChoiceInput({ spec, value, onChange, error }: Props) {
  const loaded = useChoices(spec.choicesFrom, spec.choicesKey);
  // An id means nothing to a reader, so a missing one is only called "the current choice".
  const options = withSaved(loaded, value ? [value] : [], (saved) => (spec.choicesKey ? "The current choice" : saved));
  const chosen = options.find((option) => option.value.toLowerCase() === value.toLowerCase())?.value ?? value;
  const nothing = loaded.status === "ready" && loaded.choices.length === 0;
  return (
    <Row align="end" gap={2}>
      <Field
        label={spec.label}
        hint={nothing ? "There is nothing to choose from yet." : spec.hint}
        required={spec.required}
        optional={!spec.required}
        error={error ?? (loaded.status === "failed" ? `The choices could not be loaded. ${loaded.error}` : undefined)}
      >
        <Select value={chosen} options={options} placeholder={loaded.status === "loading" ? "Loading…" : "Choose…"} onChange={(event) => onChange(event.target.value)} />
      </Field>
      {loaded.status === "failed" && <Button size="sm" onClick={loaded.reload}>Try again</Button>}
    </Row>
  );
}
