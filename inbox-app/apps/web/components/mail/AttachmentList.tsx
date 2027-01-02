"use client";

import { formatBytes } from "@app/core";
import { useState } from "react";
import { Button, DownloadButton, Grow, Row, Stack } from "@/components/ui";
import { SaveToDrive } from "@/components/drive/SaveToDrive";
import { canPreview, fileHref, FilePreview } from "./FilePreview";
import type { MailAttachment } from "./types";

/** The files that came with an email. Pictures, PDFs and plain text can be looked at here; everything else is only ever downloaded. */
export function AttachmentList({ messageId, files }: { messageId: string; files?: MailAttachment[] }) {
  const [at, setAt] = useState<number | null>(null);
  if (!files || files.length === 0) return null;
  const shown = files.filter(canPreview);
  return (
    <section aria-label="Attachments" style={{ marginTop: "var(--s-3)", borderTop: "1px solid var(--line)", paddingTop: "var(--s-3)" }}>
      <Stack gap={2} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {files.map((file) => (
          <li key={file.id}>
            <Row gap={2}>
              <Grow style={{ flexBasis: 160 }}>
                <bdi style={{ overflowWrap: "anywhere" }}>{file.name}</bdi>
                {file.size > 0 && <span className="ui-muted"> · {formatBytes(file.size)}</span>}
              </Grow>
              <Row gap={2} nowrap>
              {shown.includes(file) && <Button size="sm" icon="eye" aria-label={`Preview ${file.name}`} onClick={() => setAt(shown.indexOf(file))}>Preview</Button>}
              <DownloadButton size="sm" filename={file.name} href={fileHref(messageId, file.id)} aria-label={`Download ${file.name}`}>Download</DownloadButton>
              </Row>
            </Row>
          </li>
        ))}
        <li><SaveToDrive messageId={messageId} files={files} /></li>
      </Stack>
      {at !== null && shown[at] && <FilePreview messageId={messageId} files={shown} at={at} onMove={setAt} onClose={() => setAt(null)} />}
    </section>
  );
}
