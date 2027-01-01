"use client";

import type { ProjectThread } from "@app/db";
import Link from "next/link";
import { useState } from "react";
import { ColorDot } from "@/components/calendar/Views";
import { Badge, Button, DateTime, DropdownMenu, IconButton, Row } from "@/components/ui";
import { threadHref } from "@/components/mail/types";
import { useFiling, type Choice } from "./useFiling";
import "./projects.css";

type Props = {
  threads: ProjectThread[]; projects: Choice[]; act: boolean;
  /** project: inside one. question: the AI asks. lately: what the AI did by itself. */ mode: "project" | "question" | "lately";
};

/** Conversations filed in a project, or about to be, each with a way to put it somewhere else. */
export function Conversations({ threads, projects, act, mode }: Props) {
  const file = useFiling();
  const [busy, setBusy] = useState<string | null>(null);
  const put = async (thread: ProjectThread, to: Choice | null) => {
    setBusy(thread.threadId);
    await file(thread.threadId, to, mode === "question" ? { projectId: null, settled: false } : { projectId: thread.projectId, settled: true });
    setBusy(null);
  };
  return (
    <ul className="project-list">
      {threads.map((thread) => {
        const here = projects.find((project) => project.id === thread.projectId);
        const waiting = busy === thread.threadId;
        const others = projects.filter((project) => project.id !== thread.projectId);
        const move = (
          <DropdownMenu
            label={`Put “${thread.subject}” elsewhere`} placement="bottom-end"
            trigger={mode === "question" ? <Button size="sm" disabled={waiting} iconEnd="chevron-down">Another project</Button> : <IconButton icon="more" size="sm" disabled={waiting} label={`Put “${thread.subject}” elsewhere`} />}
            items={[
              ...others.map((project) => ({ label: project.name, icon: "arrow-right" as const, onSelect: () => void put(thread, project) })),
              ...(mode === "question" ? [] : [...(others.length ? [{ type: "separator" } as const] : []), { label: "Take it out of this project", icon: "close" as const, onSelect: () => void put(thread, null) }]),
            ]}
          />
        );
        return (
          <li key={thread.threadId}>
            <div className="project-list-main">
              <Link href={threadHref(thread.threadId)}>{thread.subject || "(no subject)"}</Link>
              <div className="ui-muted">
                {thread.from}{thread.lastAt && <> · <DateTime value={thread.lastAt} dateOnly /></>}{thread.files > 0 && ` · ${thread.files === 1 ? "1 file" : `${thread.files} files`}`}
              </div>
              {thread.source === "ai" && thread.reason && <div className="ui-muted">{mode === "project" ? "Filed by the AI: " : ""}{thread.reason}</div>}
            </div>
            {mode === "lately" && <Link href={`/projects/${encodeURIComponent(thread.projectId)}`}><Badge><ColorDot color={thread.color} /> {thread.projectName}</Badge></Link>}
            {act && (
              <Row gap={2}>
                {mode === "question" && here && <Button size="sm" variant="primary" loading={waiting} onClick={() => void put(thread, here)}>Yes, {here.name}</Button>}
                {mode === "question" && <Button size="sm" disabled={waiting} onClick={() => void put(thread, null)}>No project</Button>}
                {(mode !== "question" || others.length > 0) && move}
              </Row>
            )}
          </li>
        );
      })}
    </ul>
  );
}
