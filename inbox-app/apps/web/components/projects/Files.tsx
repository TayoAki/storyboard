"use client";

import { DOCUMENT_KINDS, DOCUMENT_KIND_TITLES, formatBytes } from "@app/core";
import type { ProjectFile } from "@app/db";
import Link from "next/link";
import { useState } from "react";
import { threadHref } from "@/components/mail/types";
import { apiRequest, Button, DateTime, Dialog, DownloadButton, DropdownMenu, Field, FormActions, IconButton, Input, Row, Stack, useApi, useToast } from "@/components/ui";
import "./projects.css";

/** The files of a project by kind, each under one clear name. The emails keep the names the senders gave. */
export function ProjectFiles({ projectId, files, act, keep }: { projectId: string; files: ProjectFile[]; act: boolean; keep: boolean }) {
  const [naming, setNaming] = useState<ProjectFile | null>(null);
  const toast = useToast();
  const copy = async (file: ProjectFile) => {
    const result = await apiRequest("/api/projects/files/keep", { method: "POST", body: { projectId, messageId: file.messageId, fileId: file.fileId } });
    if (result.ok) toast.success("Copied to Files", file.name);
    else toast.error("Could not copy it", result.error);
  };
  return (
    <>
      {DOCUMENT_KINDS.map((kind) => {
        const some = files.filter((file) => file.kind === kind);
        return some.length > 0 && (
          <section key={kind} aria-label={DOCUMENT_KIND_TITLES[kind]}>
            <h4 className="project-kind">{DOCUMENT_KIND_TITLES[kind]}</h4>
            <ul className="project-list">
              {some.map((file) => (
                <li key={`${file.messageId} ${file.fileId}`}>
                  <div className="project-list-main">
                    <bdi><strong>{file.name}</strong></bdi>
                    <div className="ui-muted">
                      {file.name !== file.original && <>Sent as <bdi>{file.original}</bdi> · </>}{file.from} · <DateTime value={file.receivedAt} dateOnly />{file.size > 0 && ` · ${formatBytes(file.size)}`} · <Link href={threadHref(file.threadId)}>Open the email</Link>
                    </div>
                  </div>
                  <Row gap={1} nowrap>
                    <DownloadButton size="sm" filename={file.name} href={`/api/mail/attachments/${encodeURIComponent(file.messageId)}/${encodeURIComponent(file.fileId)}`} aria-label={`Download ${file.name}`}>Download</DownloadButton>
                    {(act || keep) && (
                      <DropdownMenu label={`More for ${file.name}`} placement="bottom-end" trigger={<IconButton icon="more" size="sm" label={`More for ${file.name}`} />} items={[
                        ...(act ? [{ label: "Rename", icon: "edit" as const, onSelect: () => setNaming(file) }] : []),
                        ...(keep ? [{ label: "Copy to Files", icon: "upload" as const, onSelect: () => void copy(file) }] : []),
                      ]} />
                    )}
                  </Row>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <Dialog open={naming !== null} onClose={() => setNaming(null)} title="Rename the file" size="sm">{naming && <Rename key={naming.messageId + naming.fileId} file={naming} onDone={() => setNaming(null)} />}</Dialog>
    </>
  );
}

function Rename({ file, onDone }: { file: ProjectFile; onDone: () => void }) {
  const api = useApi();
  const toast = useToast();
  const [name, setName] = useState(file.name);
  const save = async (next: string) => {
    const result = await api.run("/api/projects/files", { method: "PATCH", body: { messageId: file.messageId, fileId: file.fileId, name: next } });
    if (!result.ok) return;
    toast.success("Name saved");
    onDone();
  };
  return (
    <form onSubmit={(event) => { event.preventDefault(); void save(name); }}>
      <Stack gap={4}>
        <Field label="Name" hint="Used here and when you download it. The email does not change."><Input value={name} maxLength={150} onChange={(event) => setName(event.target.value)} data-autofocus /></Field>
        <FormActions error={api.error}>
          <Button type="submit" variant="primary" loading={api.busy} disabled={!name.trim()}>Save</Button>
          {file.renamed && <Button onClick={() => void save("")}>Use the suggested name</Button>}
          <Button onClick={onDone}>Cancel</Button>
        </FormActions>
      </Stack>
    </form>
  );
}
