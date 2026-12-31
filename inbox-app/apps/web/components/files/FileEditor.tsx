"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Badge, Button, Card, Checkbox, Field, FormActions, Input, LinkButton, Row, Stack, Textarea, useApi, useConfirm, useToast } from "@/components/ui";

/** A file's name and note. */
export function FileDetails({ id, name, note, maxNote }: { id: string; name: string; note: string; maxNote: number }) {
  const api = useApi();
  const toast = useToast();
  const [draft, setDraft] = useState({ name, note });
  return (
    <Card title="Name and note">
      <form onSubmit={async (event) => {
        event.preventDefault();
        const result = await api.run(`/api/files/${id}`, { method: "PATCH", body: draft });
        if (result.ok) toast.success("Saved");
      }}>
        <Stack gap={4}>
          <Field label="File name" required hint="What people see when they get it."><Input value={draft.name} maxLength={150} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></Field>
          <Field label="Note" optional hint="Only for you. It is never sent."><Textarea rows={2} value={draft.note} maxLength={maxNote} onChange={(event) => setDraft({ ...draft, note: event.target.value })} /></Field>
          <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>Save</Button></FormActions>
        </Stack>
      </form>
    </Card>
  );
}

export type RuleChoice = { id: string; name: string; enabled: boolean; attached: boolean; /** The rule carries as many files as it may, not counting this one. */ full: boolean };

/** Which rules attach this file to the replies they draft. */
export function FileRules({ id, rules, perRule }: { id: string; rules: RuleChoice[]; perRule: number }) {
  const api = useApi();
  const toast = useToast();
  const saved = rules.filter((rule) => rule.attached).map((rule) => rule.id);
  const [chosen, setChosen] = useState(saved);
  const changed = chosen.length !== saved.length || chosen.some((rule) => !saved.includes(rule));
  return (
    <Card title="Attach it to drafts from these rules" description="When one of them drafts a reply, this file is put on the draft. You still read and send every draft yourself.">
      <Stack gap={4}>
        {rules.length === 0 ? (
          <Alert tone="info" title="None of your rules drafts replies yet" actions={<LinkButton size="sm" href="/rules">Open rules</LinkButton>}>Add “Draft a reply” to a rule, then come back to give it this file.</Alert>
        ) : (
          <Stack gap={2}>
            {rules.map((rule) => (
              <Row key={rule.id} gap={2}>
                <Checkbox
                  label={rule.name} hint={rule.full && !rule.attached ? `Already attaches ${perRule} files, the most a rule can` : undefined} disabled={rule.full && !rule.attached}
                  checked={chosen.includes(rule.id)} onChange={(event) => setChosen(event.target.checked ? [...chosen, rule.id] : chosen.filter((other) => other !== rule.id))}
                />
                {!rule.enabled && <Badge>Off</Badge>}
              </Row>
            ))}
          </Stack>
        )}
        <div className="ui-muted">Only you choose the files, here. The AI and the emails you receive have no say in it, and a file is never sent by itself.</div>
        {rules.length > 0 && (
          <FormActions error={api.error}>
            <Button variant="primary" loading={api.busy} disabled={!changed} onClick={async () => {
              const result = await api.run(`/api/files/${id}/rules`, { method: "PUT", body: { ruleIds: chosen } });
              if (result.ok) toast.success("Saved", chosen.length === 0 ? "No rule attaches this file." : undefined);
            }}>Save</Button>
          </FormActions>
        )}
      </Stack>
    </Card>
  );
}

export function DeleteFile({ id, name, rules }: { id: string; name: string; rules: number }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  return (
    <Button variant="danger" icon="trash" loading={api.busy} onClick={async () => {
      const ok = await confirm({ title: `Delete “${name}”?`, message: `${rules > 0 ? `${rules} ${rules === 1 ? "rule stops" : "rules stop"} attaching it. ` : ""}Drafts and emails that already carry it keep their copy.`, confirmLabel: "Delete", danger: true });
      if (!ok) return;
      const result = await api.run(`/api/files/${id}`, { method: "DELETE", refresh: false });
      if (!result.ok) return void toast.error("Could not delete the file", result.error);
      toast.success("File deleted");
      router.push("/files");
      router.refresh();
    }}>Delete</Button>
  );
}
