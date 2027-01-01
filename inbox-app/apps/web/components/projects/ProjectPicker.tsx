"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { Filing } from "@app/db";
import { ColorDot } from "@/components/calendar/Views";
import { apiRequest, Button, DropdownMenu, type MenuItem } from "@/components/ui";
import { useMailRights } from "@/components/mail/Rights";
import { useFiling, type Choice } from "./useFiling";

/** Above an open conversation: the project it is in, what the AI guesses, or a way to put it in one. Nothing at all without projects. */
export function ProjectPicker({ threadId, mark }: { threadId: string; /** Changes when the conversation does. */ mark?: string }) {
  const { act } = useMailRights();
  const [state, setState] = useState<{ threadId: string; filing: Filing | null; projects: Choice[] } | null>(null);
  const load = useCallback(async () => {
    const result = await apiRequest<{ filing: Filing | null; projects: Choice[] }>(`/api/projects/threads?thread=${encodeURIComponent(threadId)}`, { method: "GET" });
    if (result.ok) setState({ threadId, ...result.data });
  }, [threadId]);
  useEffect(() => void load(), [load, mark]);
  const file = useFiling(() => void load());
  if (!state || state.threadId !== threadId) return null;
  const { filing, projects } = state;
  const inside = filing?.state === "filed" ? filing : null;
  const guess = filing?.state === "asking" ? projects.find((project) => project.id === filing.projectId) : null;
  if (!act) return inside ? <Link href={`/projects/${encodeURIComponent(inside.projectId!)}`} className="mail-project"><ColorDot color={inside.color ?? 1} /> {inside.projectName}</Link> : null;
  if (projects.length === 0 && !inside) return null;
  const before = { projectId: inside?.projectId ?? null, settled: filing?.state === "none" && filing.source === "user" };
  const put = (to: Choice | null) => void file(threadId, to, before);
  const items: MenuItem[] = [
    ...(inside ? [{ label: `Open ${inside.projectName}`, icon: "arrow-right" as const, href: `/projects/${encodeURIComponent(inside.projectId!)}` }, { type: "separator" } as const] : []),
    ...projects.map((project) => ({ label: project.name, checked: inside?.projectId === project.id, onSelect: () => inside?.projectId !== project.id && put(project) })),
    ...(inside ? [{ type: "separator" } as const, { label: "Take it out of this project", icon: "close" as const, onSelect: () => put(null) }] : []),
  ];
  return (
    <span className="mail-project">
      {guess && <Button size="sm" onClick={() => put(guess)} title={filing?.reason ?? undefined}><ColorDot color={guess.color} /> In {guess.name}?</Button>}
      <DropdownMenu label="Project" trigger={<Button size="sm" variant="ghost" iconEnd="chevron-down" title={inside?.source === "ai" ? (inside.reason ?? undefined) : undefined}>{inside ? <><ColorDot color={inside.color ?? 1} /> {inside.projectName}</> : "Add to a project"}</Button>} items={items} />
    </span>
  );
}
