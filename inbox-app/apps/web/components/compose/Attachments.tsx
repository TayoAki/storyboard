"use client";

import { formatBytes } from "@app/core";
import { useRef } from "react";
import { Alert, Badge, Button, Grow, IconButton, ProgressBar, Row, Stack } from "@/components/ui";
import type { useDraftFiles } from "./useDraftFiles";

const NOTE = { uploading: "Uploading", held: "Saving to the draft", removing: "Taking it off", failed: "Not attached" } as const;

/** The files of the email being written: add, watch them arrive, take them off. */
export function Attachments({ files, disabled, hasRecipient }: { files: ReturnType<typeof useDraftFiles>; disabled: boolean; hasRecipient: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const waiting = !hasRecipient && files.items.some((file) => file.state === "held");
  return (
    <Stack gap={2} role="group" aria-label="Attached files">
      {files.items.length > 0 && (
        <Stack gap={2} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {files.items.map((file) => (
            <li key={file.key} style={{ border: "1px solid var(--line)", borderRadius: "var(--radius-sm)", padding: "var(--s-2) var(--s-3)" }}>
              <Row gap={2}>
                <Grow style={{ flexBasis: 160 }}>
                  <bdi style={{ overflowWrap: "anywhere" }}>{file.name}</bdi> <span className="ui-muted">{formatBytes(file.size)}</span>
                  {file.error && <div className="ui-muted">{file.error}</div>}
                </Grow>
                {file.state === "failed" ? <Badge tone="bad">{NOTE.failed}</Badge> : file.state !== "attached" && !(waiting && file.state === "held") && <span className="ui-muted" role="status">{NOTE[file.state]}…</span>}
                {file.state === "failed" && file.uploadId && <Button size="sm" disabled={disabled} onClick={() => files.retry(file)}>Try again</Button>}
                <IconButton icon="close" size="sm" label={`Remove ${file.name}`} disabled={disabled || file.state === "removing"} onClick={() => files.remove(file)} />
              </Row>
              {file.state === "uploading" && <ProgressBar label={`Uploading ${file.name}`} value={Math.round((file.share ?? 0) * 100)} />}
            </li>
          ))}
        </Stack>
      )}
      {waiting && <span className="ui-muted" role="status">The files are saved with the draft once there is a recipient under To.</span>}
      {files.problem && <Alert tone="bad" title="Files">{files.problem}</Alert>}
      <Row>
        <Button size="sm" icon="upload" disabled={disabled} onClick={() => input.current?.click()}>Attach files</Button>
        <input ref={input} type="file" multiple hidden aria-label="Files to attach" onChange={(event) => { const chosen = [...(event.target.files ?? [])]; event.target.value = ""; files.add(chosen); }} />
      </Row>
    </Stack>
  );
}
