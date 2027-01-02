"use client";

import { useState } from "react";
import { useMailRights } from "@/components/mail/Rights";
import type { MailAttachment } from "@/components/mail/types";
import { apiRequest, Button, Checkbox, Dialog, Field, LinkButton, Row, Select, Skeleton, Stack, useToast } from "@/components/ui";

type Facts = { drive: string | null; folders: { id: string; path: string }[]; files: { fileId: string; state: string; folder: string | null; url: string | null }[] };

/** Save the files of one email in Google Drive or OneDrive, in a folder of one's own choice. */
export function SaveToDrive({ messageId, files }: { messageId: string; files: MailAttachment[] }) {
  const { act } = useMailRights();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [facts, setFacts] = useState<Facts | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [folder, setFolder] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  if (!act) return null;
  const held = (id: string) => facts?.files.find((file) => file.fileId === id && ["saved", "saving", "moving"].includes(file.state));
  const start = async () => {
    setOpen(true);
    setFacts(null);
    setProblem(null);
    const result = await apiRequest<Facts>(`/api/drive/save?message=${encodeURIComponent(messageId)}`, { method: "GET" });
    if (!result.ok) return setProblem(result.error);
    setFacts(result.data);
    setFolder((now) => (result.data.folders.some((entry) => entry.id === now) ? now : (result.data.folders[0]?.id ?? "")));
    setChosen(files.filter((file) => !result.data.files.some((entry) => entry.fileId === file.id && ["saved", "saving", "moving"].includes(entry.state))).map((file) => file.id));
  };
  const save = async () => {
    setBusy(true);
    setProblem(null);
    for (const fileId of chosen) {
      const result = await apiRequest("/api/drive/save", { method: "POST", body: { messageId, fileId, folderId: folder } });
      if (!result.ok) { setBusy(false); return setProblem(result.error); }
      setChosen((now) => now.filter((entry) => entry !== fileId));
    }
    setBusy(false);
    setOpen(false);
    toast.success(chosen.length === 1 ? "Saving 1 file" : `Saving ${chosen.length} files`, `In “${facts!.folders.find((entry) => entry.id === folder)!.path}”. The Attachments screen shows when it is there.`);
  };
  const ready = facts?.drive && facts.folders.length > 0;
  return (
    <>
      <Button size="sm" variant="ghost" icon="upload" onClick={() => void start()}>Save to drive</Button>
      <Dialog open={open} onClose={() => setOpen(false)} size="sm" title="Save to drive" description={ready ? `In ${facts.drive}` : undefined}
        footer={ready ? <Row gap={2}><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" loading={busy} disabled={!chosen.length} onClick={() => void save()}>Save</Button></Row> : undefined}>
        <Stack gap={4}>
          {problem && <p role="alert" className="ui-error">{problem}</p>}
          {!facts && !problem && <Skeleton lines={3} />}
          {facts && !ready && <Stack gap={3}><p style={{ margin: 0 }}>{facts.drive ? "Choose the folders files can go to first." : "Connect Google Drive or OneDrive first. It takes a minute, and is done once."}</p><div><LinkButton variant="primary" href="/attachments">{facts.drive ? "Choose folders" : "Connect a drive"}</LinkButton></div></Stack>}
          {ready && (
            <>
              <Stack gap={2}>{files.map((file) => {
                const there = held(file.id);
                return <Checkbox key={file.id} label={<bdi style={{ overflowWrap: "anywhere" }}>{file.name}</bdi>} hint={there ? `In “${there.folder}”` : undefined} disabled={Boolean(there) || busy} checked={Boolean(there) || chosen.includes(file.id)} onChange={(event) => { const on = event.target.checked; setChosen((now) => (on ? [...now, file.id] : now.filter((entry) => entry !== file.id))); }} />;
              })}</Stack>
              <Field label="Folder"><Select value={folder} options={facts.folders.map((entry) => ({ value: entry.id, label: entry.path.split("/").join(" / ") }))} onChange={(event) => setFolder(event.target.value)} /></Field>
            </>
          )}
        </Stack>
      </Dialog>
    </>
  );
}
