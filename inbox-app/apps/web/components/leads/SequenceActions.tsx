"use client";

import type { EnrollmentDetail, SequenceSummary } from "@app/db";
import { useRouter } from "next/navigation";
import { Alert, Button, DropdownMenu, IconButton, LinkButton, Row, useConfirm } from "@/components/ui";
import { plural } from "@/components/people/format";
import { useSave } from "@/components/people/useSave";

/** Switch a sequence on or off, change it, or put it away. */
export function SequenceActions({ sequence }: { sequence: SequenceSummary }) {
  const router = useRouter();
  const confirm = useConfirm();
  const { save, busy } = useSave();
  const { counts } = sequence;
  const live = counts.active + counts.drafted + counts.held;
  const set = (status: string, done: string) => save(`/api/sequences/${sequence.id}`, { method: "PATCH", body: { status }, done, toastErrors: true });
  const on = async () => {
    const sends = sequence.autoSend && sequence.steps.some((step) => step.mode === "send");
    if (sends && !(await confirm({ title: `Switch on “${sequence.name}”?`, message: `It may send emails without asking you: up to ${sequence.dailyCap} in 24 hours, only to leads from a trusted form tool.${counts.active ? ` ${plural(counts.active, "person is", "people are")} waiting in it, and some steps may be due at once.` : ""}`, confirmLabel: "Switch on" }))) return;
    await set("active", "Switched on");
  };
  return (
    <>
      {sequence.status === "active" ? <Button loading={busy} onClick={() => save(`/api/sequences/${sequence.id}/pause`, { method: "POST", done: "Paused. Everybody stays where they are.", toastErrors: true })}>Pause</Button> : <Button variant="primary" loading={busy} onClick={on}>{sequence.status === "archived" ? "Use again" : "Switch on"}</Button>}
      {sequence.status !== "archived" && <LinkButton icon="plus" href={`/leads/sequences/${sequence.id}/add`}>Add people</LinkButton>}
      <DropdownMenu label="More" trigger={<IconButton icon="more" label="More" variant="secondary" />} items={[
        { label: "Edit", icon: "edit", onSelect: () => router.push(`/leads/sequences/${sequence.id}/edit`) },
        ...(sequence.status === "archived" ? [] : [{ label: "Archive", icon: "archive" as const, onSelect: async () => { if (await confirm({ title: `Archive “${sequence.name}”?`, message: live > 0 ? `${plural(live, "person leaves", "people leave")} it now. What was sent stays on record.` : "What was sent stays on record.", confirmLabel: "Archive", danger: live > 0 })) await set("archived", "Archived"); } }]),
        ...(counts.started === 0 ? [{ label: "Delete", icon: "trash" as const, danger: true, onSelect: async () => { if (await confirm({ title: `Delete “${sequence.name}”?`, message: "Nobody was ever in it.", confirmLabel: "Delete", danger: true })) await save(`/api/sequences/${sequence.id}`, { method: "DELETE", done: "Deleted", goTo: "/leads/sequences", toastErrors: true }); } }] : []),
      ]} />
    </>
  );
}

/** What the user can do about one person in a sequence, by where they are. */
export function EnrollmentActions({ person, sends }: { person: EnrollmentDetail["person"]; /** The status of the send that needs an answer. */ sends?: string }) {
  const confirm = useConfirm();
  const { save, busy } = useSave();
  const act = (what: string, done: string) => save(`/api/sequences/people/${person.id}`, { body: { do: what }, done, toastErrors: true });
  if (person.status === "drafted") {
    return (
      <Alert tone="warn" title="A draft is waiting for you" actions={<Row gap={2}>
        {person.draftId && <LinkButton size="sm" variant="primary" icon="edit" href={`/mail/compose?draft=${encodeURIComponent(person.draftId)}&returnTo=${encodeURIComponent(`/leads/sequences/people/${person.id}`)}`}>Open the draft</LinkButton>}
        <Button size="sm" loading={busy} onClick={() => act("draft_sent", "Noted")}>I have sent it</Button><Button size="sm" loading={busy} onClick={() => act("draft_skip", "Skipped")}>Go on without it</Button>
      </Row>}>The next wait begins when you send it. The app looks for that by itself, now and then.</Alert>
    );
  }
  if (person.status !== "held") return null;
  const unknown = sends === "unknown";
  return (
    <Alert tone="bad" title={unknown ? "This email may or may not have gone out" : "This step did not work"} actions={<Row gap={2}>
      {unknown && <Button size="sm" loading={busy} onClick={() => act("went_out", "Noted")}>It went out</Button>}
      <Button size="sm" loading={busy} onClick={async () => { if (await confirm({ title: "Try this step again?", message: `Look in your Sent folder first. If the email to ${person.email} is there, they would get it twice.`, confirmLabel: "It is not there, try again" })) await act("try_again", "It will be tried again"); }}>Try again</Button>
      <Button size="sm" loading={busy} onClick={() => act("skip", "Skipped")}>Go on without it</Button>
    </Row>}>{person.reason} Nothing more happens until you decide.</Alert>
  );
}

export function StopButton({ id, name }: { id: string; name: string }) {
  const confirm = useConfirm();
  const { save, busy } = useSave();
  return <Button loading={busy} onClick={async () => { if (await confirm({ title: `Take ${name} out?`, message: "They get nothing more from this sequence. A draft it left stays in your drafts.", confirmLabel: "Take out" })) await save(`/api/sequences/people/${id}/stop`, { method: "POST", done: "Taken out", toastErrors: true }); }}>Take out</Button>;
}
