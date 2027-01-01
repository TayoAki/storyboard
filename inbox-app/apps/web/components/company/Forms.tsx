"use client";

import { COMPANY_ROLE_WORDS } from "@app/core";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useSensitive } from "@/components/security/useSensitive";
import { Alert, Button, Card, CodeBlock, CopyButton, DateTime, Field, FormActions, Input, LinkButton, RadioGroup, Row, Select, Stack, useApi, useConfirm, useToast } from "@/components/ui";

/** Start a company, or rename the one in `id`. */
export function NameForm({ id, name = "", readOnly = false }: { id?: string; name?: string; readOnly?: boolean }) {
  const api = useApi();
  const toast = useToast();
  const [value, setValue] = useState(name);
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const result = await api.run(id ? `/api/company/${id}` : "/api/company", { method: id ? "PATCH" : "POST", body: { name: value } });
      if (!result.ok) return;
      if (id) toast.success("Name saved"); else window.location.assign("/company");
    }}>
      <Stack gap={4}>
        <Field label="Company name" required hint="Shown to its people and on invitations."><Input value={value} maxLength={80} disabled={readOnly} onChange={(event) => setValue(event.target.value)} /></Field>
        {!readOnly && <FormActions error={api.error}><Button type="submit" variant={id ? "secondary" : "primary"} loading={api.busy} disabled={!value.trim() || value.trim() === name}>{id ? "Save name" : "Start the company"}</Button></FormActions>}
      </Stack>
    </form>
  );
}

/** Which company these screens are about. Shown to people who are in more than one. */
export function CompanySwitch({ current, companies }: { current: string; companies: { id: string; name: string }[] }) {
  const api = useApi();
  return (
    <Field label="You are looking at">
      <Select value={current} disabled={api.busy} options={companies.map(({ id, name }) => ({ value: id, label: name }))} onChange={async (event) => {
        // A full load: the mailbox in use may change with it.
        if ((await api.run(`/api/company/${event.target.value}/select`, { refresh: false })).ok) window.location.assign("/company");
      }} />
    </Field>
  );
}

export function InviteToCompany({ id, owner, days, costs }: { id: string; owner: boolean; days: number; /** What a new person adds to the bill, or null. */ costs: string | null }) {
  const api = useApi();
  const [role, setRole] = useState("member");
  const [email, setEmail] = useState("");
  const [made, setMade] = useState<{ link: string; expiresAt: string; email: string } | null>(null);
  if (made) {
    return (
      <Card title="The invitation is ready">
        <Stack gap={4}>
          <Alert tone="warn" title="Copy the link now">It is shown only this once. The app does not send it: pass it on yourself{made.email ? ` to ${made.email}` : ", only to the person it is for"}.</Alert>
          <CodeBlock data-testid="invite-link">{made.link}</CodeBlock>
          <p className="ui-muted" style={{ margin: 0 }}>Works for one person, until <DateTime value={made.expiresAt} />.</p>
          <Row><CopyButton text={made.link} label="Copy link" variant="primary" size="md" /><Button onClick={() => { setMade(null); setEmail(""); }}>Invite someone else</Button><LinkButton href="/company/people">People</LinkButton></Row>
        </Stack>
      </Card>
    );
  }
  return (
    <Card>
      <form onSubmit={async (event) => {
        event.preventDefault();
        const result = await api.run<{ token: string; expiresAt: string }>(`/api/company/${id}/invitations`, { body: { role, email: email.trim() } });
        if (result.ok) setMade({ link: `${window.location.origin}/invite/company/${result.data.token}`, expiresAt: result.data.expiresAt, email: email.trim() });
      }}>
        <Stack gap={5}>
          {owner && <RadioGroup label="What they may do" name="role" value={role} onChange={setRole} options={(["member", "admin"] as const).map((key) => ({ value: key, label: COMPANY_ROLE_WORDS[key].label, hint: COMPANY_ROLE_WORDS[key].about }))} />}
          <Field label="Their email address" optional hint="With an address, only someone signed in with it can use the link. That is the safer choice."><Input type="email" value={email} autoComplete="off" onChange={(event) => setEmail(event.target.value)} /></Field>
          {costs && <Alert tone="info" title="This changes what you pay">{costs}</Alert>}
          <p className="ui-muted" style={{ margin: 0 }}>The link works for {days} days.</p>
          <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>Make the link</Button><LinkButton href="/company/people">Cancel</LinkButton></FormActions>
        </Stack>
      </form>
    </Card>
  );
}

export function WithdrawInvitation({ id, invitation }: { id: string; invitation: string }) {
  const api = useApi();
  const toast = useToast();
  return <Button size="sm" loading={api.busy} onClick={async () => {
    const result = await api.run(`/api/company/${id}/invitations/${invitation}`, { method: "DELETE" });
    if (result.ok) toast.success("Invitation withdrawn"); else toast.error("Not withdrawn", result.error);
  }}>Withdraw</Button>;
}

/** The two things that can be done about a person: their role, for the owner, and taking them out. */
export function PersonActions({ id, person, mayRole, mayRemove, boxes }: { id: string; person: { id: string; name: string; role: string }; mayRole: boolean; mayRemove: boolean; boxes: number }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const path = `/api/company/${id}/people/${encodeURIComponent(person.id)}`;
  return (
    <Row gap={2}>
      {mayRole && <Button size="sm" loading={api.busy} onClick={async () => {
        const next = person.role === "admin" ? "member" : "admin";
        const result = await api.run(path, { method: "PATCH", body: { role: next } });
        if (result.ok) toast.success(`${person.name} is now ${next === "admin" ? "an admin" : "a member"}`); else toast.error("Not changed", result.error);
      }}>{person.role === "admin" ? "Make a member" : "Make an admin"}</Button>}
      {mayRemove && <Button size="sm" variant="danger" loading={api.busy} onClick={async () => {
        if (!(await confirm({ title: `Remove ${person.name}?`, message: boxes ? `They lose the company’s ${boxes === 1 ? "mailbox" : "mailboxes"} at once. What they had scheduled there is not sent.` : "They are in none of the company’s mailboxes.", confirmLabel: "Remove", danger: true }))) return;
        const result = await api.run(path, { method: "DELETE" });
        if (result.ok) toast.success(`${person.name} was removed`); else toast.error("Not removed", result.error);
      }}>Remove</Button>}
    </Row>
  );
}

export function HandOver({ id, people }: { id: string; people: { id: string; name: string }[] }) {
  const sensitive = useSensitive();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [userId, setUserId] = useState("");
  return (
    <>
    <form onSubmit={async (event) => {
      event.preventDefault();
      const name = people.find((person) => person.id === userId)?.name;
      if (!(await confirm({ title: `Hand the company to ${name}?`, message: "Only they can give it back. You stay as an admin.", confirmLabel: "Hand over", danger: true }))) return;
      setError(null);
      const result = await sensitive.run(`/api/company/${id}/transfer`, { body: { userId } });
      if (!result.ok) return setError(result.cancelled ? null : result.error);
      toast.success(`${name} owns the company now`);
      router.push("/company");
    }}>
      <Stack gap={4}>
        <Field label="New owner" required><Select value={userId} placeholder="Choose someone" onChange={(event) => setUserId(event.target.value)} options={people.map((person) => ({ value: person.id, label: person.name }))} /></Field>
        <FormActions error={error}><Button type="submit" variant="danger" loading={sensitive.busy} disabled={!userId}>Hand over the company</Button></FormActions>
      </Stack>
    </form>
    {sensitive.dialog}
    </>
  );
}

export function LeaveCompany({ id, name, last }: { id: string; name: string; last: boolean }) {
  const api = useApi();
  const confirm = useConfirm();
  return (
    <Stack gap={3}>
      {api.error && <Alert tone="bad" title="You are still in the company">{api.error}</Alert>}
      <Row><Button variant="danger" loading={api.busy} onClick={async () => {
        if (!(await confirm({ title: `Leave ${name}?`, message: last ? "You are the last one. The company is removed with its plan." : "You lose its mailboxes, and need a new invitation to come back.", confirmLabel: "Leave", danger: true }))) return;
        if ((await api.run(`/api/company/${id}/leave`, { body: {}, refresh: false })).ok) window.location.assign("/accounts");
      }}>Leave this company</Button></Row>
    </Stack>
  );
}

export function JoinCompany({ token }: { token: string }) {
  const api = useApi();
  return (
    <Stack gap={3}>
      {api.error && <Alert tone="bad" title="You have not joined">{api.error}</Alert>}
      <Row>
        <Button variant="primary" loading={api.busy} onClick={async () => {
          if ((await api.run("/api/company/invitations/accept", { body: { token }, refresh: false })).ok) window.location.assign("/accounts");
        }}>Join</Button>
        <LinkButton href="/">Not now</LinkButton>
      </Row>
    </Stack>
  );
}
