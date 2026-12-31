"use client";

import { CATEGORY_COLORS, CATEGORY_LIMITS } from "@app/core";
import { useState } from "react";
import { Alert, Button, Checkbox, Dialog, Field, Input, Row, Select, Stack, Textarea, useApi, useToast } from "@/components/ui";
import { ColorDot, COLOR_NAME } from "./CategoryTag";
import { plural } from "./text";

export type EditableCategory = { id: string; name: string; description: string | null; color: string };

/** Add a category, or change the name, description and colour of one. */
export function CategoryDialog({ open, onClose, category }: { open: boolean; onClose: () => void; category?: EditableCategory }) {
  const api = useApi();
  const toast = useToast();
  const [color, setColor] = useState(category?.color ?? "grey");
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={category ? `Edit “${category.name}”` : "New category"}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="category-form" loading={api.busy}>{category ? "Save" : "Add category"}</Button>
        </>
      }
    >
      <form
        id="category-form"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const body = { name: String(form.get("name")), description: String(form.get("description")).trim() || null, color };
          const result = await api.run<{ rulesUpdated?: number }>(category ? `/api/categories/${category.id}` : "/api/categories", { method: category ? "PATCH" : "POST", body });
          if (!result.ok) return;
          const rules = result.data.rulesUpdated ?? 0;
          toast.success(category ? "Category saved" : `“${body.name.trim()}” added`, rules ? `${plural(rules, "rule")} now ${rules === 1 ? "uses" : "use"} the new name.` : undefined);
          onClose();
        }}
      >
        <Stack gap={4}>
          {api.error && <Alert tone="bad">{api.error}</Alert>}
          <Field label="Name" required hint={category ? "Rules that use this category follow the new name." : undefined}>
            <Input name="name" defaultValue={category?.name} maxLength={CATEGORY_LIMITS.name} required data-autofocus />
          </Field>
          <Field label="Who belongs here" optional hint="In your own words. The AI reads this when it sorts senders.">
            <Textarea name="description" rows={2} defaultValue={category?.description ?? ""} maxLength={CATEGORY_LIMITS.description} />
          </Field>
          <Field label="Colour">
            <Select value={color} onChange={(event) => setColor(event.target.value)} options={CATEGORY_COLORS.map((value) => ({ value, label: COLOR_NAME[value] }))} />
          </Field>
          <Row gap={2}><ColorDot color={color} /> <span className="ui-muted">How it looks beside the name</span></Row>
        </Stack>
      </form>
    </Dialog>
  );
}

/** Move everything from one category into another. */
export function MergeDialog({ from, others, onClose, onDone }: { from: EditableCategory | null; others: EditableCategory[]; onClose: () => void; onDone?: (intoId: string) => void }) {
  const api = useApi();
  const toast = useToast();
  const [into, setInto] = useState("");
  const target = others.find((category) => category.id === into);
  async function merge() {
    const result = await api.run<{ senders: number; rulesUpdated: number }>(`/api/categories/${from!.id}/merge`, { body: { into } });
    if (!result.ok) return void toast.error("Could not merge", result.error);
    const { senders, rulesUpdated } = result.data;
    toast.success(`“${from!.name}” merged into “${target?.name}”`, `${plural(senders, "sender")} moved${rulesUpdated ? `, ${plural(rulesUpdated, "rule")} updated` : ""}.`);
    onClose();
    onDone?.(into);
  }
  return (
    <Dialog
      open={from !== null}
      onClose={onClose}
      title={`Merge “${from?.name ?? ""}” into another category`}
      description="Its senders move over, rules that use it follow, and the category itself is deleted. This cannot be undone in one step."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!into} loading={api.busy} onClick={merge}>Merge</Button></>}
    >
      <Field label="Merge into">
        <Select placeholder="Choose a category" value={into} onChange={(event) => setInto(event.target.value)} options={others.map((category) => ({ value: category.id, label: category.name }))} />
      </Field>
    </Dialog>
  );
}

/** A small rule for one category, saved as an ordinary rule that can be refined on the rules screen. */
export function CategoryRuleDialog({ open, onClose, category }: { open: boolean; onClose: () => void; category: { name: string } }) {
  const api = useApi();
  const toast = useToast();
  const [does, setDoes] = useState({ archive: false, read: false, star: false });
  const [label, setLabel] = useState(category.name);
  const nothing = !label.trim() && !does.archive && !does.read && !does.star;
  const box = (key: keyof typeof does, text: string) => <Checkbox label={text} checked={does[key]} onChange={(event) => setDoes({ ...does, [key]: event.target.checked })} />;
  async function save(form: HTMLFormElement) {
    const data = new FormData(form);
    const actions = [
      ...(label.trim() ? [{ type: "label", params: { label: label.trim() } }] : []),
      ...(does.read ? [{ type: "mark_read" }] : []), ...(does.star ? [{ type: "star" }] : []), ...(does.archive ? [{ type: "archive" }] : []),
    ];
    const result = await api.run("/api/rules", { body: { name: String(data.get("name")), conditions: { category: category.name }, trustLevel: data.get("ask") ? "suggest" : "auto_reversible", actions } });
    if (!result.ok) return;
    toast.success("Rule added", "It is at the bottom of your rules.");
    onClose();
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`New rule for “${category.name}”`}
      description="For every new email from a sender in this category."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="category-rule" disabled={nothing} loading={api.busy}>Add rule</Button></>}
    >
      <form id="category-rule" onSubmit={(event) => { event.preventDefault(); void save(event.currentTarget); }}>
        <Stack gap={4}>
          {api.error && <Alert tone="bad">{api.error}</Alert>}
          <Field label="Rule name" required><Input name="name" required maxLength={80} defaultValue={`Mail from ${category.name}`} /></Field>
          <Field label="Add a label" optional><Input value={label} maxLength={60} onChange={(event) => setLabel(event.target.value)} /></Field>
          <Stack gap={2} role="group" aria-label="Also do">
            {box("read", "Mark it read")}
            {box("star", "Star it")}
            {box("archive", "Archive it")}
          </Stack>
          <Checkbox name="ask" label="Ask me first" hint="Each email waits in the review queue until you approve." defaultChecked />
        </Stack>
      </form>
    </Dialog>
  );
}
