"use client";

import { REASON_MAX } from "@app/core";
import { useState } from "react";
import { Button, Card, Field, FormActions, IconButton, Input, NumberInput, Row, Select, SimpleTable, Stack, Switch, useApi, useToast } from "@/components/ui";

import { CELL } from "./text";

type Target = { mailboxId: string; on: boolean };
export function FlagForm({ flagKey, enabled: wasEnabled, rollout: wasRollout, targets: wasTargets }: { flagKey: string; enabled: boolean; rollout: number; targets: Target[] }) {
  const api = useApi();
  const toast = useToast();
  const [enabled, setEnabled] = useState(wasEnabled);
  const [rollout, setRollout] = useState(String(wasRollout));
  const [targets, setTargets] = useState(wasTargets);
  const [mailbox, setMailbox] = useState("");
  const [choice, setChoice] = useState("on");
  const [reason, setReason] = useState("");
  const add = () => {
    const id = mailbox.trim();
    if (!id) return;
    setTargets([...targets.filter((target) => target.mailboxId !== id), { mailboxId: id, on: choice === "on" }]);
    setMailbox("");
  };
  return (
    <Card title="Who has it">
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          const result = await api.run<{ already?: boolean }>(`/api/admin/flags/${flagKey}`, { method: "PUT", body: { enabled, rollout: rollout.trim() === "" ? null : Number(rollout), targets, reason } });
          if (!result.ok) return;
          toast.success(result.data.already ? "Nothing was different" : "Flag changed");
          setReason("");
        }}
      >
        <Stack gap={5}>
          <Switch label="Switched on" hint="Off means off for everyone, whatever is chosen below." checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          <Field label="Share of mailboxes, in percent" hint="A mailbox keeps its answer. Raising the number only adds mailboxes.">
            <NumberInput min={0} max={100} step={5} value={rollout} onChange={(event) => setRollout(event.target.value)} />
          </Field>
          <Stack gap={3}>
            <SimpleTable
              caption="Mailboxes chosen one by one" empty={<p className="ui-muted" style={{ margin: 0, padding: "var(--s-3)" }}>No mailbox is chosen by itself.</p>} columns={[{ header: "Mailbox id" }, { header: "Has it" }, { header: "", align: "right" }]}
              rows={targets.map((target) => ({ key: target.mailboxId, cells: [<span key="id" style={CELL}>{target.mailboxId}</span>, target.on ? "Always" : "Never", <IconButton key="x" icon="close" size="sm" label={`Remove ${target.mailboxId}`} onClick={() => setTargets(targets.filter((entry) => entry !== target))} />] }))}
            />
            <Row gap={3} align="end">
              <Field label="Mailbox id"><Input value={mailbox} maxLength={200} onChange={(event) => setMailbox(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); add(); } }} /></Field>
              <Field label="Has it"><Select value={choice} options={[{ value: "on", label: "Always" }, { value: "off", label: "Never" }]} onChange={(event) => setChoice(event.target.value)} /></Field>
              <Button onClick={add}>Add mailbox</Button>
            </Row>
          </Stack>
          <Field label="Why" hint="Goes in the admin log." required><Input value={reason} maxLength={REASON_MAX} onChange={(event) => setReason(event.target.value)} /></Field>
          <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>Save</Button></FormActions>
        </Stack>
      </form>
    </Card>
  );
}
