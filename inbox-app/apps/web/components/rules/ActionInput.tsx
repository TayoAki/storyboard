"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Field, Input, Row, Select, Textarea, apiRequest } from "@/components/ui";
import type { ActionInput as InputSpec } from "./action-fields";
import { choicesIn, type Choice } from "./actions";

type Loaded = { status: "loading" } | { status: "ready"; choices: Choice[] } | { status: "failed"; error: string };
type Props = { spec: InputSpec; value: string; onChange: (value: string) => void; error?: string };

/** The control for an action's one parameter, drawn from its entry in action-fields.ts. */
export function ActionInput({ spec, value, onChange, error }: Props) {
  if (spec.kind === "choice") return <ChoiceInput spec={spec} value={value} onChange={onChange} error={error} />;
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

function ChoiceInput({ spec, value, onChange, error }: Props) {
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const path = spec.choicesFrom;
  const key = spec.choicesKey;
  const load = useCallback(async () => {
    if (!path) return setLoaded({ status: "ready", choices: [] });
    setLoaded({ status: "loading" });
    const result = await apiRequest<Record<string, unknown>>(path, { method: "GET" });
    const choices = result.ok ? choicesIn(result.data, key) : null;
    if (choices) setLoaded({ status: "ready", choices });
    else setLoaded({ status: "failed", error: result.ok ? "The list came back in an unexpected form." : result.error });
  }, [path, key]);
  useEffect(() => void load(), [load]);

  const choices = loaded.status === "ready" ? loaded.choices : [];
  // Never drop the saved choice because the list failed to load or no longer has it.
  const missing = value && !choices.some((choice) => choice.value === value);
  const options = missing ? [...choices, { value, label: loaded.status === "ready" ? "The current choice (no longer in the list)" : "The current choice" }] : choices;
  const problem = error ?? (loaded.status === "failed" ? `The choices could not be loaded. ${loaded.error}` : undefined);
  return (
    <Row align="end" gap={2}>
      <Field label={spec.label} hint={loaded.status === "ready" && choices.length === 0 ? "There is nothing to choose from yet." : spec.hint} required={spec.required} optional={!spec.required} error={problem}>
        <Select value={value} options={options} placeholder={loaded.status === "loading" ? "Loading…" : "Choose…"} onChange={(event) => onChange(event.target.value)} />
      </Field>
      {loaded.status === "failed" && <Button size="sm" onClick={() => void load()}>Try again</Button>}
    </Row>
  );
}
