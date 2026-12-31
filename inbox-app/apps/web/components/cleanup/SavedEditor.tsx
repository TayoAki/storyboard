"use client";

import { parseCleanupCriteria } from "@app/core";
import { useMemo, useState } from "react";
import { Alert, Button, Card, Field, FormActions, Input, LinkButton, Stack, useApi, useToast } from "@/components/ui";
import { ActionPicker, actionComplete } from "./ActionPicker";
import { CriteriaBuilder } from "./CriteriaBuilder";
import type { PresetView } from "./types";

/** Change what a saved cleanup looks for and does. Its schedule is edited beside its name, on the card above. */
export function SavedEditor({ preset, labels }: { preset: PresetView; labels: string[] }) {
  const api = useApi();
  const toast = useToast();
  const [name, setName] = useState(preset.name);
  const [criteria, setCriteria] = useState(preset.criteria);
  const [action, setAction] = useState(preset.action);
  const checked = useMemo(() => parseCleanupCriteria(criteria), [criteria]);
  const dirty = name !== preset.name || JSON.stringify([criteria, action]) !== JSON.stringify([preset.criteria, preset.action]);

  async function save() {
    if (!checked.ok) return;
    const result = await api.run(`/api/cleanup/presets/${preset.id}`, { method: "PATCH", body: { name, criteria: checked.value, action } });
    if (result.ok) toast.success("Saved", preset.schedule === "off" ? undefined : "The next scheduled run uses this.");
  }

  return (
    <Stack gap={4}>
      <Card>
        <Field label="Name"><Input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} /></Field>
      </Card>
      <CriteriaBuilder value={criteria} onChange={setCriteria} labels={labels} />
      {!checked.ok && <Alert tone="warn">{checked.error}</Alert>}
      <Card><ActionPicker value={action} onChange={setAction} labels={labels} /></Card>
      <FormActions error={api.error}>
        <Button variant="primary" loading={api.busy} disabled={!dirty || !checked.ok || !name.trim() || !actionComplete(action)} onClick={save}>Save changes</Button>
        {!dirty && <LinkButton href={`/cleanup/new?preset=${preset.id}`} icon="eye">Preview it now</LinkButton>}
        {dirty && <Button onClick={() => { setName(preset.name); setCriteria(preset.criteria); setAction(preset.action); api.clearError(); }}>Discard changes</Button>}
      </FormActions>
    </Stack>
  );
}
