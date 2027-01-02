"use client";

import { useCallback, useEffect, useState } from "react";
import { apiRequest, Button, Dialog, Field, Input, Row, Skeleton, Stack, useApi } from "@/components/ui";

type Folder = { id: string; name: string };
type Look = { folders: Folder[] | null; error: string | null };
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Walk through the drive and take a folder, or write the name of a new one. */
export function FolderPicker({ driveName, onClose }: { driveName: string; onClose: () => void }) {
  const [trail, setTrail] = useState<Folder[]>([]);
  const [look, setLook] = useState<Look | null>(null);
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const api = useApi();
  const here = trail.at(-1) ?? null;
  const load = useCallback(async (parent: string | null, still: () => boolean) => {
    setLook(null);
    const asked = await apiRequest<{ id: string }>("/api/drive/look", { method: "POST", body: { parent } });
    if (!asked.ok) return still() && setLook({ folders: null, error: asked.error });
    for (let tries = 0; tries < 40 && still(); tries++) {
      await wait(tries < 5 ? 400 : 1000);
      const found = await apiRequest<Look>(`/api/drive/look?id=${encodeURIComponent(asked.data.id)}`, { method: "GET" });
      if (!still()) return;
      if (!found.ok) return setLook({ folders: null, error: found.error });
      if (found.data.folders || found.data.error) return setLook(found.data);
    }
    if (still()) setLook({ folders: null, error: "Your drive did not answer. You can still write the name of a folder." });
  }, []);
  useEffect(() => {
    let current = true;
    void load(here?.id ?? null, () => current);
    return () => { current = false; };
  }, [here?.id, load]);

  const fresh = name.trim();
  const path = [...trail.map((folder) => folder.name.replaceAll("/", "_")), ...(fresh ? [fresh] : [])].join("/");
  const add = async () => {
    const result = await api.run("/api/drive/folders", { body: { path, about, remoteId: fresh ? null : here?.id ?? null } });
    if (result.ok) onClose();
  };
  return (
    <Dialog open onClose={onClose} title="Add a folder" description={`Open one of your folders in ${driveName}, or write a new one.`}
      footer={<Row gap={2}><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!path} loading={api.busy} onClick={() => void add()}>{path ? `Add “${path.split("/").at(-1)}”` : "Add"}</Button></Row>}>
      <Stack gap={4}>
        <nav aria-label="Where you are"><Row gap={1}>
          <Button size="sm" variant="ghost" aria-current={!here ? "true" : undefined} onClick={() => setTrail([])}>{driveName}</Button>
          {trail.map((folder, index) => <Row key={folder.id} gap={1} nowrap><span aria-hidden="true">/</span><Button size="sm" variant="ghost" aria-current={index === trail.length - 1 ? "true" : undefined} onClick={() => setTrail(trail.slice(0, index + 1))}>{folder.name}</Button></Row>)}
        </Row></nav>
        <div aria-live="polite" aria-busy={look === null} style={{ maxHeight: 220, overflowY: "auto", border: "1px solid var(--line)", borderRadius: "var(--radius)" }}>
          {look === null ? <div style={{ padding: "var(--s-3)" }}><Skeleton lines={3} /></div>
            : look.error ? <p className="ui-muted" style={{ margin: 0, padding: "var(--s-3)" }}>{look.error}</p>
            : look.folders!.length === 0 ? <p className="ui-muted" style={{ margin: 0, padding: "var(--s-3)" }}>No folders in here.</p>
            : <ul className="project-list">{look.folders!.map((folder) => <li key={folder.id} style={{ padding: "var(--s-1) var(--s-2)" }}><Button variant="ghost" size="sm" iconEnd="chevron-right" style={{ width: "100%", justifyContent: "space-between" }} onClick={() => setTrail([...trail, folder])}>{folder.name}</Button></li>)}</ul>}
        </div>
        <Field label={here ? `New folder in “${here.name}”` : "New folder"} optional hint="It is made when the first attachment goes there."><Input value={name} maxLength={150} placeholder="Invoices" onChange={(event) => setName(event.target.value)} /></Field>
        <Field label="What belongs there?" optional><Input value={about} maxLength={300} placeholder="Invoices from suppliers" onChange={(event) => setAbout(event.target.value)} /></Field>
        {api.error && <p role="alert" className="ui-error">{api.error}</p>}
      </Stack>
    </Dialog>
  );
}
