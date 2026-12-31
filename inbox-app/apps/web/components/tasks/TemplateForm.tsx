"use client";

import { TASK_PRIORITIES, TASK_PRIORITY_LABEL, TASK_REMINDERS, taskReminderLabel, type TaskReminder } from "@app/core";
import type { TaskTemplateInput } from "@app/db";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Card, Field, FormActions, Grid, Input, NumberInput, Select, Stack, Textarea, useApi, useConfirm, useToast } from "@/components/ui";
import type { Choice } from "./TaskForm";

export function TemplateForm({ id, initial, projects, people, remindTime, rules = [] }: { id?: string; initial: TaskTemplateInput; projects: Choice[]; people: Choice[]; remindTime: string; rules?: string[] }) {
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [steps, setSteps] = useState(initial.steps.join("\n"));
  const set = (patch: Partial<TaskTemplateInput>) => setForm((now) => {
    const next = { ...now, ...patch };
    if (next.dueInDays === null) return { ...next, dueTime: null, remind: "none" };
    return !next.dueTime && (next.remind === "at" || next.remind === "hour") ? { ...next, remind: "morning" } : next;
  });
  const reminders = TASK_REMINDERS.filter((kind) => kind === "none" || (kind !== "custom" && form.dueInDays !== null && ((kind !== "at" && kind !== "hour") || Boolean(form.dueTime))));
  const back = () => { router.push("/tasks/templates"); router.refresh(); };
  const url = id ? `/api/tasks/templates/${encodeURIComponent(id)}` : "/api/tasks/templates";
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const result = await api.run(url, { method: id ? "PUT" : "POST", body: { ...form, steps: steps.split("\n").map((step) => step.trim()).filter(Boolean) }, refresh: false });
      if (!result.ok) return;
      toast.success("Template saved");
      back();
    }}>
      <Stack gap={5}>
        <Card>
          <Stack gap={4}>
            <Field label="Template name" required><Input value={form.name} maxLength={100} onChange={(event) => set({ name: event.target.value })} data-autofocus /></Field>
            <Field label="Title of the task" optional hint="{subject} becomes the email’s subject and {sender} its sender. Left empty, the task is named after the subject."><Input value={form.title} maxLength={200} placeholder="Pay: {subject}" onChange={(event) => set({ title: event.target.value })} /></Field>
            <Field label="Notes" optional><Textarea rows={3} maxLength={10_000} value={form.notes} onChange={(event) => set({ notes: event.target.value })} /></Field>
            <Field label="Steps" optional hint="One on each line."><Textarea rows={4} value={steps} onChange={(event) => setSteps(event.target.value)} /></Field>
            <Grid min={190} style={{ alignItems: "start" }}>
              <Field label="Project"><Select value={form.projectId ?? ""} onChange={(event) => set({ projectId: event.target.value || null })} options={[{ value: "", label: "No project" }, ...projects.map((one) => ({ value: one.id, label: one.name }))]} /></Field>
              <Field label="Who does it"><Select value={form.assigneeId ?? ""} onChange={(event) => set({ assigneeId: event.target.value || null })} options={[{ value: "", label: "Nobody yet" }, ...people.map((one) => ({ value: one.id, label: one.name }))]} /></Field>
              <Field label="Priority"><Select value={form.priority} onChange={(event) => set({ priority: event.target.value as TaskTemplateInput["priority"] })} options={TASK_PRIORITIES.map((value) => ({ value, label: TASK_PRIORITY_LABEL[value] }))} /></Field>
              <Field label="Due after how many days" optional hint="0 is the same day."><NumberInput min={0} max={365} value={form.dueInDays ?? ""} onChange={(event) => set({ dueInDays: event.target.value === "" ? null : Number(event.target.value) })} /></Field>
              <Field label="At" optional><Input type="time" value={form.dueTime ?? ""} disabled={form.dueInDays === null} onChange={(event) => set({ dueTime: event.target.value || null })} /></Field>
              <Field label="Reminder"><Select value={form.remind} onChange={(event) => set({ remind: event.target.value as TaskReminder })} options={reminders.map((value) => ({ value, label: taskReminderLabel(value, remindTime) }))} /></Field>
              <Field label="Minutes it takes" optional><NumberInput min={1} max={6000} step={5} value={form.minutes ?? ""} onChange={(event) => set({ minutes: event.target.value === "" ? null : Number(event.target.value) })} /></Field>
            </Grid>
          </Stack>
        </Card>
        <FormActions error={api.error}>
          <Button type="submit" variant="primary" loading={api.busy}>Save template</Button>
          {id && <Button variant="danger" icon="trash" onClick={async () => {
            if (!(await confirm({ title: `Delete the template “${initial.name}”?`, message: rules.length ? `Used by ${rules.map((rule) => `“${rule}”`).join(", ")}. Without it, ${rules.length === 1 ? "that rule makes" : "those rules make"} plain tasks named after the subject.` : "Tasks made from it stay as they are.", confirmLabel: "Delete", danger: true }))) return;
            if ((await api.run(url, { method: "DELETE", refresh: false })).ok) back();
          }}>Delete</Button>}
          <Link href="/tasks/templates">Cancel</Link>
        </FormActions>
      </Stack>
    </form>
  );
}
