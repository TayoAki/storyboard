"use client";

import { useState } from "react";
import {
  Alert, Badge, Button, Card, Checkbox, CodeView, CopyButton, Dialog, EmptyState, Field, FormActions, Input, LinkButton, RelativeTime, Row, Select, Stack, Table, useApi,
  useConfirm, useDisclosure, useToast, DateTime, type Column,
} from "@/components/ui";
import { useSensitive } from "@/components/security/useSensitive";
import { curlCommand } from "./curl";
import { STATE_BADGE, type KeyView } from "./shared";

export type ScopeOption = { value: string; label: string; about: string };
type Made = { key: KeyView; token: string };

const EXPIRY = [
  { value: "", label: "Never" },
  { value: "7", label: "In 7 days" },
  { value: "30", label: "In 30 days" },
  { value: "90", label: "In 90 days" },
  { value: "365", label: "In a year" },
];

export function KeysPanel({ keys, scopes, limit, baseUrl }: { keys: KeyView[]; scopes: ScopeOption[]; limit: number; baseUrl: string }) {
  const api = useApi();
  const sensitive = useSensitive();
  const [problem, setProblem] = useState<string | null>(null);
  const toast = useToast();
  const confirm = useConfirm();
  const create = useDisclosure();
  const [made, setMade] = useState<Made | null>(null);
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<string[]>(["read"]);
  const [expiry, setExpiry] = useState("");
  const active = keys.filter((key) => key.state !== "revoked").length;
  const scopeLabel = (value: string) => scopes.find((scope) => scope.value === value)?.label ?? value;

  async function submit() {
    const expiresAt = expiry ? new Date(Date.now() + Number(expiry) * 86_400_000).toISOString() : null;
    setProblem(null);
    const result = await sensitive.run<Made>("/api/developers/keys", { body: { name, scopes: chosen, expiresAt } });
    if (!result.ok) return void (result.cancelled || setProblem(result.error));
    create.onClose();
    setName("");
    setChosen(["read"]);
    setExpiry("");
    setMade(result.data);
  }

  async function rotate(key: KeyView) {
    if (!(await confirm({ title: `Replace the key “${key.name}”?`, message: "You get a new key with the same permissions. The old one stops working at once, so update your script right after.", confirmLabel: "Replace key" }))) return;
    const result = await sensitive.run<Made>(`/api/developers/keys/${key.id}/rotate`);
    if (result.ok) setMade(result.data);
    else if (!result.cancelled) toast.error("Could not replace the key", result.error);
  }

  async function revoke(key: KeyView) {
    if (!(await confirm({ title: `Revoke the key “${key.name}”?`, message: "Anything using it stops working at once. This cannot be undone.", confirmLabel: "Revoke", danger: true }))) return;
    const result = await api.run(`/api/developers/keys/${key.id}`, { method: "DELETE" });
    if (result.ok) toast.success("Key revoked");
    else toast.error("Could not revoke the key", result.error);
  }

  const columns: Column<KeyView>[] = [
    { key: "name", header: "Name", sortable: true, cell: (key) => <Stack gap={1}><strong>{key.name}</strong><code className="ui-muted">{key.prefix}…</code></Stack> },
    { key: "scopes", header: "May", cell: (key) => <Row gap={1}>{key.scopes.map((scope) => <Badge key={scope}>{scopeLabel(scope)}</Badge>)}</Row> },
    { key: "state", header: "Status", sortable: true, cell: (key) => <Badge tone={STATE_BADGE[key.state].tone}>{STATE_BADGE[key.state].label}</Badge> },
    { key: "lastUsedAt", header: "Last used", sortable: true, nowrap: true, cell: (key) => (key.lastUsedAt ? <RelativeTime value={key.lastUsedAt} /> : <span className="ui-muted">Never</span>) },
    { key: "useCount", header: "Requests", sortable: true, align: "right", cell: (key) => key.useCount.toLocaleString("en") },
    { key: "expiresAt", header: "Expires", sortable: true, nowrap: true, cell: (key) => (key.expiresAt ? <DateTime value={key.expiresAt} dateOnly /> : <span className="ui-muted">Never</span>) },
  ];

  return (
    <>
      <Card
        flush
        title="Keys"
        description={`${active} of ${limit} in use. A key works for this mailbox only.`}
        actions={<Button variant="primary" icon="plus" onClick={create.onOpen} disabled={active >= limit}>New key</Button>}
      >
        <Table
          caption="API keys"
          columns={columns}
          rows={keys}
          rowKey={(key) => key.id}
          empty={<EmptyState compact icon="key" title="No keys yet" description="Make a key to let a script read your activity, manage rules or work through the review queue." action={<Button onClick={create.onOpen}>New key</Button>} />}
          rowActions={(key) => (
            <>
              <LinkButton size="sm" href={`/developers/keys/${key.id}`}>Requests</LinkButton>
              {key.state !== "revoked" && <Button size="sm" onClick={() => rotate(key)}>Replace</Button>}
              {key.state !== "revoked" && <Button size="sm" variant="danger" onClick={() => revoke(key)}>Revoke</Button>}
            </>
          )}
        />
      </Card>

      <Dialog
        open={create.open}
        onClose={create.onClose}
        title="New key"
        description="Give it only what the script needs."
        footer={<FormActions error={problem}><Button onClick={create.onClose}>Cancel</Button><Button variant="primary" loading={sensitive.busy} disabled={!name.trim() || chosen.length === 0} onClick={submit}>Make key</Button></FormActions>}
      >
        <Stack gap={4}>
          <Field label="Name" hint="Where it will be used, for example “Reporting script”." required>
            <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} data-autofocus />
          </Field>
          <Stack gap={2}>
            <strong>What it may do</strong>
            {scopes.map((scope) => (
              <Checkbox
                key={scope.value}
                label={scope.label}
                hint={scope.about}
                checked={chosen.includes(scope.value)}
                onChange={(event) => setChosen((now) => (event.target.checked ? [...now, scope.value] : now.filter((value) => value !== scope.value)))}
              />
            ))}
          </Stack>
          <Field label="Expires"><Select value={expiry} onChange={(event) => setExpiry(event.target.value)} options={EXPIRY} /></Field>
        </Stack>
      </Dialog>

      <Dialog
        open={made !== null}
        onClose={() => setMade(null)}
        dismissible={false}
        size="lg"
        title="Copy your key now"
        footer={<Button variant="primary" onClick={() => setMade(null)}>I have copied it</Button>}
      >
        {made && (
          <Stack gap={4}>
            <Alert tone="warn" title="This is the only time the key is shown">Only a fingerprint of it is stored, so it cannot be shown again. If you lose it, replace the key.</Alert>
            <Field label={`Key “${made.key.name}”`}>
              <Row gap={2} nowrap>
                <Input readOnly value={made.token} onFocus={(event) => event.target.select()} style={{ fontFamily: "var(--font-mono, monospace)" }} />
                <CopyButton text={made.token} label="Copy key" variant="primary" />
              </Row>
            </Field>
            <CodeView title="Try it" language="text" value={curlCommand({ method: "GET", url: `${baseUrl}/api/v1/account`, key: made.token })} />
          </Stack>
        )}
      </Dialog>
      {sensitive.dialog}
    </>
  );
}
