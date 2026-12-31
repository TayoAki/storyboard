"use client";

import { formatBytes } from "@app/core";
import { DownloadButton, Grow, Row, Stack } from "@/components/ui";
import type { MailAttachment } from "./types";

/** The files that came with an email. They are only ever downloaded, never shown or opened here. */
export function AttachmentList({ messageId, files }: { messageId: string; files?: MailAttachment[] }) {
  if (!files || files.length === 0) return null;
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
              <DownloadButton size="sm" filename={file.name} href={`/api/mail/attachments/${encodeURIComponent(messageId)}/${encodeURIComponent(file.id)}`} aria-label={`Download ${file.name}`}>Download</DownloadButton>
            </Row>
          </li>
        ))}
      </Stack>
    </section>
  );
}
