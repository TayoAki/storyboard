"use client";

import type { AccessPolicy } from "@app/core";
import { useState } from "react";
import { Alert, Button, Card, Field, FormActions, Input, RadioGroup, Row, Select, Stack, useApi, useConfirm, useToast } from "@/components/ui";
import type { Colleague } from "./MemberActions";

const WHO = [{ value: "member", label: "Members and admins" }, { value: "admin", label: "Only admins" }];
const QUESTIONS: { key: keyof AccessPolicy; label: string; hint: string }[] = [
  { key: "send", label: "Who may send email", hint: "“Only admins” also means only admins can approve an action that sends. Members can still write drafts." },
  { key: "rules", label: "Who may change rules", hint: "Rules, categories, digests, the cold-email filter and what the app learns." },
  { key: "replies", label: "Who may change saved replies and facts", hint: "Everyone who can write can still use them." },
];

export function SettingsForm({ name, policy, readOnly }: { name: string | null; policy: AccessPolicy; readOnly: boolean }) {
  const api = useApi();
  const toast = useToast();
  const [team, setTeam] = useState(name ?? "");
  const [draft, setDraft] = useState(policy);
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const result = await api.run("/api/team/settings", { method: "PUT", body: { name: team.trim() || null, ...draft } });
      if (result.ok) toast.success("Team settings saved", "They count from everyone’s next click.");
    }}>
      <fieldset disabled={readOnly} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
        <Stack gap={5}>
          <Card title="Name"><Field label="Team name" optional hint="Shown here and on invitations."><Input value={team} maxLength={60} onChange={(event) => setTeam(event.target.value)} /></Field></Card>
          <Card title="What members may do" description="The owner and admins can always do all of this. Viewers never can.">
            <Stack gap={5}>
              {QUESTIONS.map(({ key, label, hint }) => (
                <RadioGroup key={key} label={label} hint={hint} name={key} inline value={draft[key]} onChange={(value) => setDraft({ ...draft, [key]: value as "member" | "admin" })} options={WHO} />
              ))}
            </Stack>
          </Card>
          {!readOnly && <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>Save</Button></FormActions>}
        </Stack>
      </fieldset>
    </form>
  );
}

export function TransferForm({ mailbox, people }: { mailbox: string; people: Colleague[] }) {
  const api = useApi();
  const [userId, setUserId] = useState("");
  const [typed, setTyped] = useState("");
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const result = await api.run("/api/team/transfer", { body: { userId, confirm: typed }, refresh: false });
      if (result.ok) window.location.assign("/team");
    }}>
      <Stack gap={4}>
        <Field label="New owner" required><Select value={userId} placeholder="Choose someone" onChange={(event) => setUserId(event.target.value)} options={people.map((person) => ({ value: person.id, label: person.name }))} /></Field>
        <Field label={`Type ${mailbox} to confirm`} required><Input value={typed} autoComplete="off" onChange={(event) => setTyped(event.target.value)} /></Field>
        <FormActions error={api.error}><Button type="submit" variant="danger" loading={api.busy} disabled={!userId || typed.trim().toLowerCase() !== mailbox.toLowerCase()}>Hand over ownership</Button></FormActions>
      </Stack>
    </form>
  );
}

export function LeaveButton({ mailbox }: { mailbox: string }) {
  const api = useApi();
  const confirm = useConfirm();
  return (
    <Stack gap={3}>
      {api.error && <Alert tone="bad" title="You are still in the team">{api.error}</Alert>}
      <Row>
        <Button variant="danger" loading={api.busy} onClick={async () => {
          if (!(await confirm({ title: `Leave ${mailbox}?`, message: "You need a new invitation to come back.", confirmLabel: "Leave", danger: true }))) return;
          const result = await api.run("/api/team/leave", { refresh: false });
          if (result.ok) window.location.assign("/");
        }}>Leave this team</Button>
      </Row>
    </Stack>
  );
}

export function SampleButton() {
  const api = useApi();
  const toast = useToast();
  return (
    <Button icon="flask" loading={api.busy} onClick={async () => {
      const result = await api.run<{ people: number; conversations: number }>("/api/team/sample");
      if (result.ok) toast.success("Sample team added", `${result.data.people} people and ${result.data.conversations} conversations.`);
      else toast.error("Nothing was added", result.error);
    }}>Fill with sample data</Button>
  );
}
