"use client";

import { useState, type FormEvent } from "react";
import { Badge, Button, Card, Checkbox, Dialog, EmptyState, Field, FormActions, Input, Row, Select, Stack, useConfirm } from "@/components/ui";
import { useSave } from "./useSave";
import "./mail.css";

type Identity = { id: string; email: string; name: string; signatureId: string | null; isDefault: boolean };
type Values = Omit<Identity, "id"> & { id?: string };

/** The names and addresses to write as. Only addresses the mail service allows can be chosen. */
export function IdentityManager({ identities, addresses, signatures }: { identities: Identity[]; addresses: string[]; signatures: { id: string; name: string }[] }) {
  const [editing, setEditing] = useState<Values | null>(null);
  const confirm = useConfirm();
  const { save, busy, problem, setProblem } = useSave();
  const start = (values: Values) => { setProblem(null); setEditing(values); };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const { id, ...body } = editing!;
    if (await save(id ? `/api/mail/identities/${encodeURIComponent(id)}` : "/api/mail/identities", { method: id ? "PUT" : "POST", body }, { done: "Saved" })) setEditing(null);
  };
  const remove = async (entry: Identity) => {
    if (await confirm({ title: `Remove ${entry.name || entry.email}?`, message: "You can no longer choose it when writing. Emails sent with it do not change.", confirmLabel: "Remove", danger: true })) void save(`/api/mail/identities/${encodeURIComponent(entry.id)}`, { method: "DELETE" }, { done: "Removed" });
  };
  const add = <Button icon="plus" onClick={() => start({ email: addresses[0] ?? "", name: "", signatureId: null, isDefault: identities.length === 0 })}>Add a name and address</Button>;
  return (
    <>
      {identities.length === 0 ? <EmptyState icon="user" title="You write as the mailbox itself" description="Add a name to go with your address, or another address your mail service lets you send from." action={add} /> : (
        <Card flush title="You can write as" actions={add}>
          <ul className="mail-results">
            {identities.map((entry) => (
              <li key={entry.id} style={{ flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 220px", minWidth: 0, overflowWrap: "anywhere" }}>
                  <strong>{entry.name || entry.email}</strong> {entry.isDefault && <Badge tone="good">Used unless you choose another</Badge>}
                  <div className="ui-muted">{entry.name ? entry.email : "Without a name"}{entry.signatureId ? ` · signature “${signatures.find((signature) => signature.id === entry.signatureId)?.name ?? ""}”` : ""}</div>
                </div>
                <Row gap={2}><Button size="sm" icon="edit" onClick={() => start(entry)}>Change</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => void remove(entry)}>Remove</Button></Row>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Dialog open={editing !== null} onClose={() => setEditing(null)} title={editing?.id ? "Change how you write" : "Write as"} size="sm">
        {editing && (
          <form onSubmit={(event) => void submit(event)}>
            <Stack gap={4}>
              <Field label="Name" hint="What people see as the sender."><Input value={editing.name} maxLength={80} data-autofocus onChange={(event) => setEditing({ ...editing, name: event.target.value })} /></Field>
              <Field label="Address" required hint="The addresses your mail service allows."><Select value={editing.email} onChange={(event) => setEditing({ ...editing, email: event.target.value })} options={[...new Set([...addresses, editing.email])].filter(Boolean).map((email) => ({ value: email, label: email, disabled: !addresses.includes(email) }))} /></Field>
              <Field label="Signature"><Select value={editing.signatureId ?? ""} onChange={(event) => setEditing({ ...editing, signatureId: event.target.value || null })} options={[{ value: "", label: "The usual one" }, ...signatures.map(({ id, name }) => ({ value: id, label: name }))]} /></Field>
              <Checkbox label="Use this unless I choose another" checked={editing.isDefault} onChange={(event) => setEditing({ ...editing, isDefault: event.target.checked })} />
              <FormActions error={problem}><Button type="submit" variant="primary" loading={busy}>Save</Button></FormActions>
            </Stack>
          </form>
        )}
      </Dialog>
    </>
  );
}
