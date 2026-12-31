"use client";

import type { ProjectInput } from "@app/db";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ColorDot } from "@/components/calendar/Views";
import { COLOR_NAMES } from "@/components/calendar/links";
import { Button, Dialog, Field, FormActions, Input, Row, Select, Stack, Textarea, useApi, useConfirm, useDisclosure, useToast } from "@/components/ui";

function ProjectForm({ id, initial, onDone }: { id?: string; initial: ProjectInput; onDone: () => void }) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const set = (patch: Partial<ProjectInput>) => setForm((now) => ({ ...now, ...patch }));
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const result = await api.run<{ id: string }>(id ? `/api/tasks/projects/${encodeURIComponent(id)}` : "/api/tasks/projects", { method: id ? "PUT" : "POST", body: form });
      if (!result.ok) return;
      toast.success(id ? "Project saved" : "Project made");
      onDone();
      if (!id) router.push(`/tasks/projects/${encodeURIComponent(result.data.id)}`);
    }}>
      <Stack gap={4}>
        <Field label="Name" required><Input value={form.name} maxLength={100} onChange={(event) => set({ name: event.target.value })} data-autofocus /></Field>
        <Field label="Notes" optional><Textarea rows={3} maxLength={5000} value={form.notes} onChange={(event) => set({ notes: event.target.value })} /></Field>
        <Field label="Finished by" optional><Input type="date" value={form.dueDay ?? ""} onChange={(event) => set({ dueDay: event.target.value || null })} /></Field>
        <Field label="Colour"><Select value={String(form.color)} onChange={(event) => set({ color: Number(event.target.value) })} options={COLOR_NAMES.map((name, index) => ({ value: String(index + 1), label: name }))} /></Field>
        <Row gap={2}><ColorDot color={form.color} /><span className="ui-muted">Shown beside its tasks.</span></Row>
        <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>{id ? "Save" : "Make the project"}</Button><Button onClick={onDone}>Cancel</Button></FormActions>
      </Stack>
    </form>
  );
}

export function NewProjectButton() {
  const dialog = useDisclosure();
  return (
    <>
      <Button variant="primary" icon="plus" onClick={dialog.onOpen}>New project</Button>
      <Dialog open={dialog.open} onClose={dialog.onClose} title="New project"><ProjectForm initial={{ name: "", notes: "", color: 1, dueDay: null }} onDone={dialog.onClose} /></Dialog>
    </>
  );
}

export function ProjectControls({ id, initial, archived, open }: { id: string; initial: ProjectInput; archived: boolean; open: number }) {
  const dialog = useDisclosure();
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  const router = useRouter();
  const url = `/api/tasks/projects/${encodeURIComponent(id)}`;
  return (
    <>
      <Button icon="edit" onClick={dialog.onOpen}>Edit project</Button>
      <Button loading={api.busy} onClick={async () => {
        if (!archived && open > 0 && !(await confirm({ title: "Close this project?", message: `${open === 1 ? "1 task is" : `${open} tasks are`} still open. They stay on your lists.`, confirmLabel: "Close it" }))) return;
        const result = await api.run(url, { method: "PATCH", body: { archived: !archived } });
        if (result.ok) toast.success(archived ? "Project opened again" : "Project closed"); else toast.error("That did not work", result.error);
      }}>{archived ? "Open again" : "Close project"}</Button>
      <Button variant="danger" icon="trash" loading={api.busy} onClick={async () => {
        if (!(await confirm({ title: `Delete the project “${initial.name}”?`, message: "Its tasks stay, without a project. This cannot be undone.", confirmLabel: "Delete", danger: true }))) return;
        const result = await api.run(url, { method: "DELETE", refresh: false });
        if (!result.ok) return void toast.error("Could not delete it", result.error);
        router.push("/tasks/projects");
        router.refresh();
      }}>Delete</Button>
      <Dialog open={dialog.open} onClose={dialog.onClose} title="Edit project"><ProjectForm key={String(dialog.open)} id={id} initial={initial} onDone={dialog.onClose} /></Dialog>
    </>
  );
}
