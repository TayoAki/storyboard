"use client";

import type { DriveFile, DriveState } from "@app/db";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { threadHref } from "@/components/mail/types";
import { apiRequest, Badge, Button, DateTime, DropdownMenu, IconButton, LinkButton, Row, useToast } from "@/components/ui";
import "../projects/projects.css";

type Choice = { id: string; path: string };
const SAID: Partial<Record<DriveState, { words: string; tone: "info" | "good" | "bad" | "neutral" }>> = {
  saving: { words: "Saving", tone: "info" }, moving: { words: "Moving", tone: "info" }, removing: { words: "Taking it out", tone: "info" },
  removed: { words: "Taken out", tone: "neutral" }, skipped: { words: "Not saved", tone: "neutral" }, failed: { words: "Not saved", tone: "bad" },
};
const last = (path: string) => path.split("/").at(-1)!;

/** Attachments: the ones the AI asks about, or what became of the others. */
export function DriveFiles({ files, folders, act, mode }: { files: DriveFile[]; folders: Choice[]; act: boolean; mode: "question" | "done" }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const say = async (file: DriveFile, body: { do: string; folderId?: string }, done: string, undo?: () => void) => {
    setBusy(file.id);
    const result = await apiRequest(`/api/drive/files/${file.id}`, { method: "POST", body });
    setBusy(null);
    if (!result.ok) return void toast.error("That was not done", result.error);
    router.refresh();
    toast({ title: done, tone: "good", ...(undo ? { action: { label: "Undo", onClick: undo } } : {}) });
  };
  const save = (file: DriveFile, folder: Choice) => say(file, { do: "save", folderId: folder.id }, `Saving in “${last(folder.path)}”`);
  const move = (file: DriveFile, folder: Choice) => {
    const from = folders.find((entry) => entry.id === file.folderId);
    return say(file, { do: "move", folderId: folder.id }, `Moving to “${last(folder.path)}”`, from && (() => void say(file, { do: "move", folderId: from.id }, `Moving back to “${last(from.path)}”`)));
  };
  return (
    <ul className="project-list">
      {files.map((file) => {
        const waiting = busy === file.id;
        const here = folders.find((folder) => folder.id === file.folderId);
        const others = folders.filter((folder) => folder !== here);
        const state = SAID[file.state];
        const again = ["skipped", "removed", "failed"].includes(file.state);
        return (
          <li key={file.id}>
            <div className="project-list-main">
              <bdi><strong>{file.name}</strong></bdi>
              <div className="ui-muted">{file.from} · <Link href={threadHref(file.threadId)}>{file.subject || "(no subject)"}</Link> · <DateTime value={file.receivedAt} dateOnly /></div>
              {file.reason && file.source === "ai" && <div className="ui-muted">{file.reason}</div>}
              {file.error && <div role="status" className="ui-error">{file.error}</div>}
            </div>
            {mode === "done" && (state ? <Badge tone={state.tone}>{state.words}</Badge> : <Badge tone="good">{file.folder?.split("/").join(" / ")}</Badge>)}
            <Row gap={2}>
              {act && mode === "question" && (
                <>
                  {here && <Button size="sm" variant="primary" loading={waiting} onClick={() => void save(file, here)}>Save in “{last(here.path)}”</Button>}
                  {others.length > 0 && <DropdownMenu label={`Folder for ${file.name}`} placement="bottom-end" trigger={<Button size="sm" disabled={waiting} iconEnd="chevron-down">{here ? "Another folder" : "Choose a folder"}</Button>} items={others.map((folder) => ({ label: folder.path.split("/").join(" / "), onSelect: () => void save(file, folder) }))} />}
                  <Button size="sm" variant="ghost" disabled={waiting} onClick={() => void say(file, { do: "skip" }, "Not saved")}>Don’t save</Button>
                </>
              )}
              {mode === "done" && file.state === "saved" && file.url && <LinkButton size="sm" href={file.url}>Open</LinkButton>}
              {act && mode === "done" && (file.state === "saved" || again) && (
                <DropdownMenu label={`More for ${file.name}`} placement="bottom-end" trigger={<IconButton size="sm" icon="more" label={`More for ${file.name}`} disabled={waiting} />} items={[
                  ...(again ? folders : others).map((folder) => ({ label: `${again ? "Save in" : "Move to"} ${folder.path.split("/").join(" / ")}`, icon: "arrow-right" as const, onSelect: () => void (again ? save : move)(file, folder) })),
                  ...(file.state === "saved" ? [...(others.length ? [{ type: "separator" } as const] : []), { label: "Take it out of the drive", icon: "trash" as const, onSelect: () => void say(file, { do: "remove" }, "Goes to the trash of your drive") }] : []),
                ]} />
              )}
            </Row>
          </li>
        );
      })}
    </ul>
  );
}
