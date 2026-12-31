"use client";

import type { TagWithCount } from "@app/db";
import { useState } from "react";
import { Badge, Button, Card, Dialog, EmptyState, Field, FormActions, Grow, Input, LinkButton, Row, SegmentedControl, Stack, useConfirm, type Tone } from "@/components/ui";
import { plural } from "./format";
import { useSave } from "./useSave";

const TONES = [["neutral", "Grey"], ["info", "Blue"], ["good", "Green"], ["warn", "Amber"], ["bad", "Red"], ["accent", "Accent"]] as const;

export function TagManager({ tags }: { tags: TagWithCount[] }) {
  const [open, setOpen] = useState<TagWithCount | "new" | null>(null);
  const confirm = useConfirm();
  const { save } = useSave();
  return (
    <Card title={plural(tags.length, "tag")} actions={<Button size="sm" variant="primary" icon="plus" onClick={() => setOpen("new")}>New tag</Button>}>
      {tags.length === 0 ? <EmptyState compact icon="tag" title="No tags yet" description="Tags group people your own way: customers, press, suppliers." /> : (
        <Stack gap={3} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {tags.map((tag) => (
            <li key={tag.id}>
              <Row gap={3}>
                <Grow style={{ flexBasis: 200 }}><Badge tone={tag.tone as Tone}>{tag.name}</Badge> <span className="ui-muted">{plural(tag.people, "person", "people")}</span></Grow>
                <Row gap={1}>
                  <LinkButton size="sm" variant="ghost" href={`/people?tags=${tag.id}`}>See them</LinkButton>
                  <Button size="sm" variant="ghost" onClick={() => setOpen(tag)}>Edit</Button>
                  <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: `Delete the tag “${tag.name}”?`, message: `${tag.people > 0 ? `${plural(tag.people, "person loses", "people lose")} it. ` : ""}The people stay. Segments that use it find nobody by it.`, confirmLabel: "Delete", danger: true })) await save(`/api/people/tags/${tag.id}`, { method: "DELETE", done: "Tag deleted", toastErrors: true }); }}>Delete</Button>
                </Row>
              </Row>
            </li>
          ))}
        </Stack>
      )}
      <Dialog open={open !== null} onClose={() => setOpen(null)} title={open === "new" ? "New tag" : "Edit tag"}>{open && <TagForm tag={open === "new" ? null : open} onDone={() => setOpen(null)} />}</Dialog>
    </Card>
  );
}

function TagForm({ tag, onDone }: { tag: TagWithCount | null; onDone: () => void }) {
  const { save, busy, problem } = useSave();
  const [name, setName] = useState(tag?.name ?? "");
  const [tone, setTone] = useState<string>(tag?.tone ?? "neutral");
  return (
    <form onSubmit={async (event) => { event.preventDefault(); if (await save(tag ? `/api/people/tags/${tag.id}` : "/api/people/tags", { method: tag ? "PATCH" : "POST", body: { name, tone }, done: "Saved" })) onDone(); }}>
      <Stack gap={4}>
        <Field label="Name" error={problem?.message}><Input value={name} maxLength={40} data-autofocus onChange={(event) => setName(event.target.value)} /></Field>
        <div style={{ maxWidth: "100%", overflowX: "auto" }}><SegmentedControl label="Colour" size="sm" value={tone} onChange={setTone} options={TONES.map(([value, label]) => ({ value: value as string, label }))} /></div>
        <Row><Badge tone={tone as Tone}>{name || "How it looks"}</Badge></Row>
        <FormActions><Button type="submit" variant="primary" loading={busy} disabled={!name.trim()}>Save</Button><Button onClick={onDone}>Cancel</Button></FormActions>
      </Stack>
    </form>
  );
}
