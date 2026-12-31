"use client";

import { TASK_PRIORITIES, TASK_PRIORITY_LABEL, TASK_REMINDERS, taskReminderLabel, type TaskReminder } from "@app/core";
import type { TaskFields } from "@app/db";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Card, Field, FormActions, Grid, Input, NumberInput, Select, Stack, Textarea, useApi, useToast } from "@/components/ui";
import { taskHref } from "./links";
import { RepeatField } from "./RepeatField";

export type Choice = { id: string; name: string };
export type TaskFormProps = {
  /** Set when changing a task. */
  id?: string; initial: TaskFields; projects: Choice[]; people: Choice[]; remindTime: string; /** False: no channel is chosen, so a reminder shows only in the app. */ hasChannel: boolean; back: string;
  /** What the new task is about. The server reads the email itself. */
  messageId?: string; suggestionId?: string; steps?: string[]; fromTemplate?: boolean; repeating?: boolean;
};
const blank = (text: string) => text || null;

export function TaskForm({ id, initial, projects, people, remindTime, hasChannel, back, messageId, suggestionId, steps: firstSteps, fromTemplate, repeating }: TaskFormProps) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [steps, setSteps] = useState((firstSteps ?? []).join("\n"));
  const set = (patch: Partial<TaskFields>) => setForm((now) => ({ ...now, ...patch }));
  /** A reminder that no longer fits the dates goes back to none, in sight. */
  const setDue = (patch: { dueDay?: string | null; dueTime?: string | null }) => setForm((now) => {
    const next = { ...now, ...patch };
    if (!next.dueDay) return { ...next, dueTime: null, repeat: null, remind: next.remind === "custom" ? "custom" : "none" };
    return !next.dueTime && (next.remind === "at" || next.remind === "hour") ? { ...next, remind: "morning" } : next;
  });
  const reminders = TASK_REMINDERS.filter((kind) => kind === "none" || (kind === "custom" ? !form.repeat : Boolean(form.dueDay) && ((kind !== "at" && kind !== "hour") || Boolean(form.dueTime))));

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const list = steps.split("\n").map((step) => step.trim()).filter(Boolean);
    const result = id
      ? await api.run<{ id?: string }>(`/api/tasks/${encodeURIComponent(id)}`, { method: "PATCH", body: form, refresh: false })
      : await api.run<{ id?: string }>("/api/tasks", { body: { fields: form, steps: list, ...(messageId ? { messageId } : {}), ...(suggestionId ? { suggestionId } : {}), ...(fromTemplate ? { fromTemplate } : {}) }, refresh: false });
    if (!result.ok) return;
    toast.success(id ? "Task saved" : "Task made");
    router.push(taskHref(id ?? result.data.id!));
    router.refresh();
  };

  return (
    <form onSubmit={save}>
      <Stack gap={5}>
        <Card>
          <Stack gap={4}>
            <Field label="Title" required><Input value={form.title} maxLength={200} onChange={(event) => set({ title: event.target.value })} data-autofocus /></Field>
            <Field label="Notes" optional><Textarea rows={4} value={form.notes} maxLength={10_000} onChange={(event) => set({ notes: event.target.value })} /></Field>
            {!id && <Field label="Steps" optional hint="One on each line."><Textarea rows={3} value={steps} onChange={(event) => setSteps(event.target.value)} /></Field>}
            <Grid min={190} style={{ alignItems: "start" }}>
              <Field label="Project"><Select value={form.projectId ?? ""} onChange={(event) => set({ projectId: blank(event.target.value) })} options={[{ value: "", label: "No project" }, ...projects.map((one) => ({ value: one.id, label: one.name }))]} /></Field>
              <Field label="Who does it"><Select value={form.assigneeId ?? ""} onChange={(event) => set({ assigneeId: blank(event.target.value) })} options={[{ value: "", label: "Nobody yet" }, ...people.map((one) => ({ value: one.id, label: one.name }))]} /></Field>
              <Field label="Priority"><Select value={form.priority} onChange={(event) => set({ priority: event.target.value as TaskFields["priority"] })} options={TASK_PRIORITIES.map((value) => ({ value, label: TASK_PRIORITY_LABEL[value] }))} /></Field>
            </Grid>
          </Stack>
        </Card>
        <Card title="When">
          <Stack gap={4}>
            <Grid min={170} style={{ alignItems: "start" }}>
              <Field label="Due" optional><Input type="date" value={form.dueDay ?? ""} onChange={(event) => setDue({ dueDay: blank(event.target.value) })} /></Field>
              <Field label="At" optional><Input type="time" value={form.dueTime ?? ""} disabled={!form.dueDay} onChange={(event) => setDue({ dueTime: blank(event.target.value) })} /></Field>
              <Field label="Planned for" optional hint="The day you mean to work on it."><Input type="date" value={form.planDay ?? ""} onChange={(event) => set({ planDay: blank(event.target.value) })} /></Field>
              <Field label="Minutes it takes" optional><NumberInput min={1} max={6000} step={5} value={form.minutes ?? ""} onChange={(event) => set({ minutes: event.target.value === "" ? null : Number(event.target.value) })} /></Field>
            </Grid>
            <Grid min={190} style={{ alignItems: "start" }}>
              <Field label="Reminder" hint={form.remind !== "none" && !hasChannel ? "No channel is chosen in the task settings, so it only shows on the Today screen." : undefined}>
                <Select value={form.remind} onChange={(event) => set({ remind: event.target.value as TaskReminder })} options={reminders.map((value) => ({ value, label: taskReminderLabel(value, remindTime) }))} />
              </Field>
              {form.remind === "custom" && <Field label="Reminder day" required><Input type="date" value={form.remindDay ?? ""} onChange={(event) => set({ remindDay: blank(event.target.value) })} /></Field>}
              {form.remind === "custom" && <Field label="Reminder time" required><Input type="time" value={form.remindTime ?? ""} onChange={(event) => set({ remindTime: blank(event.target.value) })} /></Field>}
            </Grid>
            <RepeatField value={form.repeat} day={form.dueDay} onChange={(repeat) => set({ repeat, ...(repeat && form.remind === "custom" ? { remind: "none" as const } : {}) })} />
            {repeating && <span className="ui-muted">A new due date moves only this one. Everything else you change here also holds for the ones after it.</span>}
          </Stack>
        </Card>
        <FormActions error={api.error}>
          <Button type="submit" variant="primary" loading={api.busy}>{id ? "Save" : "Make the task"}</Button>
          <Link href={back}>Cancel</Link>
        </FormActions>
      </Stack>
    </form>
  );
}
