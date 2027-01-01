"use client";

import { dayLabel } from "@app/core";
import type { TaskProject } from "@app/db";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ColorDot } from "@/components/calendar/Views";
import { refreshOverview } from "@/components/mail/mail-overview";
import { apiRequest, Badge, Card, DropdownMenu, IconButton, Row, Stack, useToast } from "@/components/ui";
import "./projects.css";

export type GridProject = TaskProject & { threads: number; files: number };
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

/** The open projects in the person's own order. Drag a card, or move it from its menu. */
export function ProjectGrid({ projects, today, act }: { projects: GridProject[]; today: string; act: boolean }) {
  const [list, setList] = useState(projects);
  const [dragged, setDragged] = useState<string | null>(null);
  const toast = useToast();
  const router = useRouter();
  useEffect(() => setList(projects), [projects]);

  const save = async (next: GridProject[]) => {
    if (next.every((project, index) => project.id === projects[index]?.id)) return;
    setList(next);
    const result = await apiRequest("/api/projects/order", { method: "PUT", body: { ids: next.map((project) => project.id) } });
    if (!result.ok) {
      setList(projects);
      toast.error("Could not save the order", result.error);
    }
    refreshOverview();
    router.refresh();
  };
  const moved = (from: number, to: number) => {
    const next = [...list];
    next.splice(to, 0, ...next.splice(from, 1));
    return next;
  };
  const pin = async (project: GridProject) => {
    const result = await apiRequest(`/api/projects/${encodeURIComponent(project.id)}/pin`, { method: "PUT", body: { pinned: !project.pinned } });
    if (!result.ok) return void toast.error("Could not pin it", result.error);
    toast.success(project.pinned ? "Unpinned" : "Pinned to the mail sidebar");
    refreshOverview();
    router.refresh();
  };

  return (
    <ul className="project-grid" onDragOver={(event) => dragged && event.preventDefault()} onDrop={(event) => event.preventDefault()}>
      {list.map((project, index) => (
        <li
          key={project.id} draggable={act} data-dragged={dragged === project.id || undefined}
          onDragStart={(event) => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", project.name); setDragged(project.id); }}
          onDragOver={(event) => {
            const from = list.findIndex((entry) => entry.id === dragged);
            if (from === -1) return;
            event.preventDefault();
            if (from !== index) setList(moved(from, index));
          }}
          onDrop={(event) => event.preventDefault()}
          onDragEnd={(event) => {
            setDragged(null);
            // Let go outside the list, or Escape: as it was.
            if (event.dataTransfer.dropEffect === "none") setList(projects);
            else void save(list);
          }}
        >
          <Card
            fill title={<Row gap={2}><ColorDot color={project.color} /><Link href={`/projects/${encodeURIComponent(project.id)}`} draggable={false}>{project.name}</Link></Row>}
            actions={act && (
              <Row gap={1} nowrap>
                <IconButton icon="star" size="sm" label={project.pinned ? `Unpin ${project.name}` : `Pin ${project.name}`} aria-pressed={project.pinned} className={project.pinned ? "project-pinned" : undefined} onClick={() => void pin(project)} />
                <DropdownMenu label={`Move ${project.name}`} placement="bottom-end" trigger={<IconButton icon="more" size="sm" label={`Move ${project.name}`} />} items={[
                  { label: "Move up", icon: "chevron-up", disabled: index === 0, onSelect: () => void save(moved(index, index - 1)) },
                  { label: "Move down", icon: "chevron-down", disabled: index === list.length - 1, onSelect: () => void save(moved(index, index + 1)) },
                ]} />
              </Row>
            )}
          >
            <Stack gap={2}>
              {project.notes && <span className="ui-muted project-about">{project.notes}</span>}
              <span>{count(project.threads, "conversation")} · {count(project.files, "file")} · {count(project.open, "open task")}</span>
              {(project.overdue > 0 || project.dueDay) && (
                <Row gap={2}>
                  {project.overdue > 0 && <Badge tone="bad">{project.overdue} overdue</Badge>}
                  {project.dueDay && <Badge tone={project.open > 0 && project.dueDay < today ? "bad" : "neutral"} icon="calendar">Finished by {dayLabel(project.dueDay)}</Badge>}
                </Row>
              )}
            </Stack>
          </Card>
        </li>
      ))}
    </ul>
  );
}
