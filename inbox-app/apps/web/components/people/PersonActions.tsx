"use client";

import type { Person, PersonTag } from "@app/db";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, Button, DropdownMenu, Field, IconButton, Input, LinkButton, Popover, Row, Stack, useConfirm, type Tone } from "@/components/ui";
import { personName } from "./format";
import { useSave } from "./useSave";

export function PersonActions({ person }: { person: Pick<Person, "id" | "name" | "email" | "blocked"> }) {
  const router = useRouter();
  const confirm = useConfirm();
  const { save, busy } = useSave();
  const block = async () => {
    if (await confirm({ title: `Never write to ${personName(person)} automatically?`, message: `${person.email} goes on the do-not-contact list, and their sequences stop now. You can still write to them yourself.`, confirmLabel: "Add to the list" })) {
      await save("/api/people/do-not-contact", { body: { entries: [person.email] }, done: "Added to the do-not-contact list", toastErrors: true });
    }
  };
  const remove = async () => {
    if (await confirm({ title: `Delete ${personName(person)}?`, message: "Their notes and leads go too, and they leave every sequence. Your emails are not touched, and new mail does not bring them back.", confirmLabel: "Delete", danger: true })) {
      await save(`/api/people/${person.id}`, { method: "DELETE", done: "Deleted", goTo: "/people", toastErrors: true });
    }
  };
  return (
    <>
      <LinkButton variant="primary" icon="edit" href={`/mail/compose?to=${encodeURIComponent(person.email)}&returnTo=${encodeURIComponent(`/people/${person.id}`)}`}>Write to them</LinkButton>
      <LinkButton href={`/leads/new?person=${person.id}`} icon="star">New lead</LinkButton>
      <DropdownMenu label="More" trigger={<IconButton icon="more" label="More" variant="secondary" loading={busy} />} items={[
        { label: "Edit details", icon: "edit", onSelect: () => router.push(`/people/${person.id}/edit`) },
        { label: "Merge with somebody", icon: "users", onSelect: () => router.push(`/people/merge?a=${person.id}`) },
        ...(person.blocked ? [{ label: "On the do-not-contact list", icon: "x-circle" as const, onSelect: () => router.push(`/people/do-not-contact?q=${encodeURIComponent(person.email)}`) }] : [{ label: "Do not contact", icon: "x-circle" as const, onSelect: block }]),
        { type: "separator" as const }, { label: "Delete", icon: "trash" as const, danger: true, onSelect: remove },
      ]} />
    </>
  );
}

/** A person's tags: put on, take off, or make a new one, right where they are shown. */
export function TagEditor({ personId, tags, all }: { personId: string; tags: PersonTag[]; all: { id: string; name: string; tone: string }[] }) {
  const { save, busy, problem } = useSave();
  const [name, setName] = useState("");
  const change = (tagId: string, on: boolean) => save("/api/people/bulk", { body: { do: "tag", ids: [personId], tagId, on }, toastErrors: true });
  const others = all.filter((tag) => !tags.some((own) => own.id === tag.id));
  return (
    <Row gap={1}>
      {tags.map((tag) => <Row key={tag.id} gap={0} nowrap><Badge tone={tag.tone as Tone}>{tag.name}</Badge><IconButton icon="close" size="sm" label={`Take off ${tag.name}`} onClick={() => change(tag.id, false)} /></Row>)}
      <Popover label="Add a tag" trigger={<Button size="sm" variant="ghost" icon="plus" loading={busy}>Tag</Button>}>
        {(close) => (
          <Stack gap={3} style={{ width: 240 }}>
            {others.length > 0 && <Row gap={1}>{others.map((tag) => <Button key={tag.id} size="sm" onClick={async () => { await change(tag.id, true); close(); }}>{tag.name}</Button>)}</Row>}
            <form onSubmit={async (event) => {
              event.preventDefault();
              const made = await save<{ id: string }>("/api/people/tags", { body: { name } });
              if (made) { await change(made.id, true); setName(""); close(); }
            }}>
              <Stack gap={2}><Field label="New tag" error={problem?.message}><Input value={name} maxLength={40} onChange={(event) => setName(event.target.value)} /></Field><Row><Button type="submit" size="sm" variant="primary" disabled={!name.trim()} loading={busy}>Add</Button></Row></Stack>
            </form>
          </Stack>
        )}
      </Popover>
    </Row>
  );
}
