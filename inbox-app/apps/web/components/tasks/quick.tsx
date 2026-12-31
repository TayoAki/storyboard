"use client";

import { dayLabel } from "@app/core";
import type { TaskFields } from "@app/db";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Card, Field, FilterBar, Grow, Input, Row, Select, useApi, useToast } from "@/components/ui";
import type { Choice } from "./TaskForm";

/** Small controls in lists: change one thing, add a task with only a title, and narrow a list down. */

function QuickSelect({ taskId, label, value, options, field }: { taskId: string; label: string; value: string; options: { value: string; label: string }[]; field: "planDay" | "assigneeId" }) {
  const api = useApi();
  const toast = useToast();
  return (
    <Select aria-label={label} value={value} disabled={api.busy} style={{ width: "auto", maxWidth: 170 }} options={options} onChange={async (event) => {
      const result = await api.run(`/api/tasks/${encodeURIComponent(taskId)}`, { method: "PATCH", body: { [field]: event.target.value || null } });
      if (!result.ok) toast.error("Could not change it", result.error);
    }} />
  );
}
export function PlanSelect({ taskId, title, planDay, days }: { taskId: string; title: string; planDay: string | null; days: string[] }) {
  const other = planDay && !days.includes(planDay) ? [{ value: planDay, label: dayLabel(planDay, false) }] : [];
  return <QuickSelect taskId={taskId} field="planDay" label={`Plan “${title}” for`} value={planDay ?? ""} options={[{ value: "", label: "No day yet" }, ...other, ...days.map((day) => ({ value: day, label: dayLabel(day, false) }))]} />;
}
export function PersonSelect({ taskId, title, assigneeId, people }: { taskId: string; title: string; assigneeId: string | null; people: Choice[] }) {
  return <QuickSelect taskId={taskId} field="assigneeId" label={`Who does “${title}”`} value={assigneeId ?? ""} options={[{ value: "", label: "Nobody" }, ...people.map((one) => ({ value: one.id, label: one.name }))]} />;
}

const EMPTY: TaskFields = { title: "", notes: "", priority: "normal", projectId: null, assigneeId: null, dueDay: null, dueTime: null, planDay: null, minutes: null, remind: "none", remindDay: null, remindTime: null, repeat: null };
/** A title and Enter. Everything else can be filled in later. */
export function QuickAdd({ fields, label }: { fields: Partial<TaskFields>; label: string }) {
  const api = useApi();
  const toast = useToast();
  const [title, setTitle] = useState("");
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      if (!title.trim()) return;
      const result = await api.run("/api/tasks", { body: { fields: { ...EMPTY, ...fields, title } } });
      if (result.ok) setTitle(""); else toast.error("Could not add the task", result.error);
    }}>
      <Row nowrap><Grow><Input aria-label={label} placeholder={label} value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} /></Grow><Button type="submit" icon="plus" loading={api.busy}>Add</Button></Row>
    </form>
  );
}

/** Project and person, kept in the page address. */
export function ListFilters({ path, project, person, projects, people }: { path: string; project?: string; person?: string; projects: Choice[]; people: Choice[] }) {
  const router = useRouter();
  const go = (next: { project?: string; person?: string }) => {
    const params = new URLSearchParams(Object.entries({ project, person, ...next }).filter((entry): entry is [string, string] => Boolean(entry[1])));
    router.push(params.size ? `${path}?${params}` : path);
  };
  return (
    <FilterBar label="Narrow the tasks down">
      <div style={{ minWidth: 180 }}><Select aria-label="Project" value={project ?? ""} onChange={(event) => go({ project: event.target.value })} options={[{ value: "", label: "Every project" }, { value: "none", label: "No project" }, ...projects.map((one) => ({ value: one.id, label: one.name }))]} /></div>
      <div style={{ minWidth: 180 }}><Select aria-label="Person" value={person ?? ""} onChange={(event) => go({ person: event.target.value })} options={[{ value: "", label: "Everyone" }, { value: "none", label: "Nobody" }, ...people.map((one) => ({ value: one.id, label: one.name }))]} /></div>
      {(project || person) && <Button variant="ghost" onClick={() => router.push(path)}>Clear</Button>}
    </FilterBar>
  );
}

/** On the new-task screen: start from a template. */
export function TemplatePicker({ templates, value, keep }: { templates: Choice[]; value?: string; keep: Record<string, string> }) {
  const router = useRouter();
  if (templates.length === 0) return null;
  return (
    <Card>
      <Field label="Start from a template" hint="Choosing one fills in the form again.">
        <Select value={value ?? ""} onChange={(event) => router.replace(`/tasks/new?${new URLSearchParams({ ...keep, ...(event.target.value ? { template: event.target.value } : {}) })}`)} options={[{ value: "", label: "No template" }, ...templates.map((one) => ({ value: one.id, label: one.name }))]} />
      </Field>
    </Card>
  );
}
