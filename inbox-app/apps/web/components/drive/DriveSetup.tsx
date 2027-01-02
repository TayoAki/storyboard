"use client";

import { DRIVE_LIMITS } from "@app/core";
import type { DriveChoice, DriveFolder } from "@app/db";
import { useState } from "react";
import { Button, Card, Field, FormActions, Grow, IconButton, Input, Row, Select, Stack, Switch, Textarea, useApi, useConfirm, useToast } from "@/components/ui";
import { FolderPicker } from "./FolderPicker";
import "../projects/projects.css";

export function UseDrive({ id, children, primary }: { id: string; children: string; primary?: boolean }) {
  const api = useApi();
  const toast = useToast();
  return <Button size="sm" variant={primary ? "primary" : "secondary"} loading={api.busy} onClick={async () => {
    const result = await api.run("/api/drive/settings", { method: "PUT", body: { drive: id } });
    if (!result.ok) toast.error("That was not saved", result.error);
  }}>{children}</Button>;
}

/** The folders attachments may go to, each with a word on what belongs there. */
export function Folders({ folders, manage, driveName }: { folders: DriveFolder[]; manage: boolean; driveName: string }) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  return (
    <Card flush title="Folders" description={`Attachments only go to folders on this list, in ${driveName}.`} actions={manage && <Button size="sm" variant={folders.length ? "secondary" : "primary"} icon="plus" onClick={() => setAdding(true)}>Add a folder</Button>}>
      {folders.length === 0
        ? <p className="ui-muted" style={{ margin: 0, padding: "0 var(--s-4) var(--s-4)" }}>None yet. Two or three are enough to start, for example “Invoices” and “Contracts”.</p>
        : (
          <ul className="project-list">
            {folders.map((folder) => (
              <li key={folder.id}>
                {editing === folder.id ? <About folder={folder} onDone={() => setEditing(null)} /> : (
                  <>
                    <div className="project-list-main">
                      <strong>{folder.path.split("/").join(" / ")}</strong>
                      <div className="ui-muted">{folder.about || "No description."}{folder.files > 0 && ` · ${folder.files === 1 ? "1 file" : `${folder.files} files`}`}</div>
                    </div>
                    {manage && (
                      <Row gap={1} nowrap>
                        <IconButton size="sm" icon="edit" label={`Describe ${folder.path}`} onClick={() => setEditing(folder.id)} />
                        <IconButton size="sm" icon="close" label={`Take ${folder.path} off the list`} disabled={api.busy} onClick={async () => {
                          if (!(await confirm({ title: `Take “${folder.path}” off the list?`, message: "No more attachments go there. The folder and everything in it stay in your drive.", confirmLabel: "Take it off" }))) return;
                          const result = await api.run(`/api/drive/folders/${folder.id}`, { method: "DELETE" });
                          if (!result.ok) toast.error("That was not saved", result.error);
                        }} />
                      </Row>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      {adding && <FolderPicker driveName={driveName} onClose={() => setAdding(false)} />}
    </Card>
  );
}

function About({ folder, onDone }: { folder: DriveFolder; onDone: () => void }) {
  const api = useApi();
  const [about, setAbout] = useState(folder.about);
  return (
    <form style={{ flex: 1 }} onSubmit={async (event) => { event.preventDefault(); if ((await api.run(`/api/drive/folders/${folder.id}`, { method: "PATCH", body: { about } })).ok) onDone(); }}>
      <Stack gap={3}>
        <Field label={`What belongs in “${folder.path}”?`}><Input autoFocus value={about} maxLength={300} placeholder="Invoices from suppliers" onChange={(event) => setAbout(event.target.value)} /></Field>
        <FormActions error={api.error}><Button size="sm" type="submit" variant="primary" loading={api.busy}>Save</Button><Button size="sm" onClick={onDone}>Cancel</Button></FormActions>
      </Stack>
    </form>
  );
}

/** What the AI goes by, in the person's own words, and a try on recent mail. */
export function Words({ instructions, manage, act, ready }: { instructions: string; manage: boolean; act: boolean; ready: boolean }) {
  const [text, setText] = useState(instructions);
  const api = useApi();
  const scan = useApi();
  const toast = useToast();
  const save = async () => {
    const result = await api.run("/api/drive/settings", { method: "PUT", body: { instructions: text } });
    return result.ok;
  };
  return (
    <Card title="In your words" description="How you would explain it to somebody who files for you.">
      <Stack gap={4}>
        <Field label="Instructions" optional hint="Anything that is not clear from the folders: who sends what, what to leave alone.">
          <Textarea rows={4} maxLength={DRIVE_LIMITS.instructions} value={text} disabled={!manage} placeholder={"Invoices and receipts go to Finance. Signed contracts go to the folder of the client.\nLeave brochures and flyers alone."} onChange={(event) => setText(event.target.value)} />
        </Field>
        <FormActions error={api.error ?? scan.error}>
          {manage && <Button variant={text === instructions ? "secondary" : "primary"} disabled={text === instructions} loading={api.busy} onClick={async () => { if (await save()) toast.success("Instructions saved"); }}>Save</Button>}
          {act && <Button icon="eye" disabled={!ready} loading={scan.busy} onClick={async () => {
            if (manage && text !== instructions && !(await save())) return;
            if ((await scan.run("/api/drive/scan", { body: {} })).ok) toast.success("Looking at your latest attachments", "Nothing is saved until you say so.");
          }}>Try it on recent email</Button>}
        </FormActions>
      </Stack>
    </Card>
  );
}

/** On, off, and whether it asks first. */
export function DriveSwitches({ auto, ask, manage, ready, problem, drives, drive }: { auto: boolean; ask: boolean; manage: boolean; ready: boolean; problem: string | null; drives: DriveChoice[]; drive: string }) {
  const api = useApi();
  const toast = useToast();
  const save = async (change: object, done: string) => {
    const result = await api.run("/api/drive/settings", { method: "PUT", body: change });
    if (result.ok) toast.success(done);
    else toast.error("That was not saved", result.error);
  };
  return (
    <Card title="By itself">
      <Stack gap={4}>
        <Switch label="Save the attachments of new email" hint={problem ?? (ready ? "The AI picks the folder. Logos, calendar invitations and programs are left out." : "Add a folder first.")} checked={auto} disabled={!manage || api.busy || (!ready && !auto)} onChange={(event) => void save({ auto: event.target.checked }, event.target.checked ? "New attachments are saved from now on" : "New attachments are no longer saved")} />
        <Switch label="Ask me every time" hint="Without this, you are only asked when the AI is not sure." checked={ask} disabled={!manage || api.busy} onChange={(event) => void save({ ask: event.target.checked }, event.target.checked ? "You are asked about every file" : "You are asked only when it is not clear")} />
        {drives.length > 1 && manage && (
          <Row><Grow style={{ maxWidth: 360 }}><Field label="Drive" hint="Each drive has its own list of folders."><Select value={drive} disabled={api.busy} options={drives.map((entry) => ({ value: entry.id, label: entry.name }))} onChange={(event) => void save({ drive: event.target.value }, "Drive changed")} /></Field></Grow></Row>
        )}
      </Stack>
    </Card>
  );
}
