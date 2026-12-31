"use client";

import { ROLE_WORDS, type Role } from "@app/core";
import type { LeavingWork } from "@app/db";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Dialog, Field, RadioGroup, Row, Select, Stack, useApi, useDisclosure, useToast } from "@/components/ui";
import { plural } from "./text";

export type Colleague = { id: string; name: string };
const NOBODY = "";

/** What stops when a person goes, in words. */
export function LeavingList({ work }: { work: LeavingWork }) {
  const lines = [
    work.sends > 0 && `${plural(work.sends, "scheduled email")} will not be sent. The drafts stay.`,
    work.approvals > 0 && `${plural(work.approvals, "approved action")} that has not run will go back to the review queue.`.replace("actions that has", "actions that have"),
    work.keys > 0 && `${plural(work.keys, "API key")} will stop working for good.`,
    work.chats > 0 && `${plural(work.chats, "Telegram chat")} will be unlinked.`,
    work.invitations > 0 && `${plural(work.invitations, "open invitation")} will be withdrawn.`,
  ].filter(Boolean);
  if (lines.length === 0) return <p style={{ margin: 0 }}>Nothing is waiting to run.</p>;
  return <ul style={{ margin: 0, paddingLeft: "var(--s-5)" }}>{lines.map((line) => <li key={String(line)}>{line}</li>)}</ul>;
}

export function RoleForm({ userId, name, role }: { userId: string; name: string; role: Role }) {
  const api = useApi();
  const toast = useToast();
  const [value, setValue] = useState<string>(role);
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const result = await api.run(`/api/team/members/${userId}`, { method: "PATCH", body: { role: value } });
      if (result.ok) toast.success(`${name} is now ${value === "admin" ? "an admin" : `a ${value}`}`, "It counts from their next click.");
      else toast.error("The role was not changed", result.error);
    }}>
      <Stack gap={4}>
        <RadioGroup label="Role" name="role" value={value} onChange={setValue} options={(["admin", "member", "viewer"] as const).map((key) => ({ value: key, label: ROLE_WORDS[key].label, hint: ROLE_WORDS[key].about }))} />
        <Row><Button type="submit" variant="primary" loading={api.busy} disabled={value === role}>Save role</Button></Row>
      </Stack>
    </form>
  );
}

export function RemoveMember({ userId, name, work, colleagues }: { userId: string; name: string; work: LeavingWork; colleagues: Colleague[] }) {
  const router = useRouter();
  const dialog = useDisclosure();
  const api = useApi();
  const toast = useToast();
  const [handTo, setHandTo] = useState(NOBODY);
  const remove = async () => {
    const result = await api.run(`/api/team/members/${userId}`, { method: "DELETE", body: { handTo: handTo || null }, refresh: false });
    if (!result.ok) return void toast.error("Not removed", result.error);
    toast.success(`${name} was removed`);
    router.push("/team");
    router.refresh();
  };
  return (
    <>
      <Row><Button variant="danger" icon="x-circle" onClick={dialog.onOpen}>Remove from the team</Button></Row>
      <Dialog open={dialog.open} onClose={dialog.onClose} title={`Remove ${name}?`} description="They lose access at once. Their account and their other mailboxes stay as they are."
        footer={<><Button onClick={dialog.onClose} data-autofocus>Cancel</Button><Button variant="danger" loading={api.busy} onClick={remove}>Remove</Button></>}>
        <Stack gap={4}>
          <LeavingList work={work} />
          {work.conversations > 0 && (
            <Field label={`Who takes over their ${plural(work.conversations, "open conversation")}?`}>
              <Select value={handTo} onChange={(event) => setHandTo(event.target.value)} options={[{ value: NOBODY, label: "Nobody: leave them unassigned" }, ...colleagues.map((person) => ({ value: person.id, label: person.name }))]} />
            </Field>
          )}
        </Stack>
      </Dialog>
    </>
  );
}

export function HandoverForm({ userId, name, count, colleagues }: { userId: string; name: string; count: number; colleagues: Colleague[] }) {
  const router = useRouter();
  const api = useApi();
  const toast = useToast();
  const [to, setTo] = useState("");
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const result = await api.run<{ moved: number }>(`/api/team/members/${userId}/handover`, { body: { to } });
      if (!result.ok) return void toast.error("Nothing was moved", result.error);
      toast.success(`${plural(result.data.moved, "conversation")} moved`);
      router.push(`/team/members/${userId}`);
    }}>
      <Stack gap={4}>
        <Field label={`Give ${plural(count, "open conversation")} of ${name} to`} required>
          <Select value={to} onChange={(event) => setTo(event.target.value)} placeholder="Choose someone" options={colleagues.map((person) => ({ value: person.id, label: person.name }))} />
        </Field>
        <Row><Button type="submit" variant="primary" loading={api.busy} disabled={!to || count === 0}>Hand over</Button></Row>
      </Stack>
    </form>
  );
}
