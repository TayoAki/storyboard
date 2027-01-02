"use client";

import { formatBytes, previewKind } from "@app/core";
import { useEffect, useState } from "react";
import { Button, Dialog, DownloadButton, ErrorState, Grow, IconButton, LinkButton, Row, Skeleton, useMedia } from "@/components/ui";
import type { MailAttachment } from "./types";

export const fileHref = (messageId: string, fileId: string) => `/api/mail/attachments/${encodeURIComponent(messageId)}/${encodeURIComponent(fileId)}`;
/** Above this a browser takes too long to show it: download it instead. */
const MAX_SHOWN = 25 * 1024 * 1024;
export const canPreview = (file: MailAttachment) => previewKind(file) !== null && file.size <= MAX_SHOWN;

type Shown = { state: "loading" } | { state: "failed"; why: string } | { state: "ready"; text: string | null; cut: boolean; url: string | null; pdf?: boolean };

/** One file. It is fetched first, so that what goes wrong is said in words and not as a broken picture. */
function Look({ href, file }: { href: string; file: MailAttachment }) {
  const kind = previewKind(file);
  // Phones have no PDF viewer inside a page: there it opens by itself.
  const roomy = useMedia("(min-width: 761px) and (hover: hover)", true);
  const alone = kind === "pdf" && !roomy;
  const [shown, setShown] = useState<Shown>({ state: "loading" });
  useEffect(() => {
    if (alone) return;
    const stop = new AbortController();
    let url: string | null = null;
    void (async () => {
      try {
        const response = await fetch(href, { signal: stop.signal });
        if (!response.ok) {
          const answer = await response.json().catch(() => null) as { error?: string } | null;
          return setShown({ state: "failed", why: answer?.error ?? "The file could not be read." });
        }
        if ((response.headers.get("content-type") ?? "").startsWith("text/plain")) return setShown({ state: "ready", text: await response.text(), cut: response.headers.has("x-cut"), url: null });
        const blob = await response.blob();
        url = URL.createObjectURL(blob);
        if (stop.signal.aborted) return URL.revokeObjectURL(url);
        setShown({ state: "ready", text: null, cut: false, url, pdf: blob.type === "application/pdf" });
      } catch {
        if (!stop.signal.aborted) setShown({ state: "failed", why: "Could not reach the server. Check your connection." });
      }
    })();
    return () => {
      stop.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [href, alone]);

  if (alone) return <div className="mail-file-open"><LinkButton variant="primary" icon="external" href={href} target="_blank" rel="noreferrer">Open the PDF</LinkButton></div>;
  if (shown.state === "loading") return <div className="mail-file-open" aria-busy="true"><Skeleton lines={6} /></div>;
  if (shown.state === "failed") return <ErrorState title="No preview" message={shown.why} />;
  if (shown.text !== null) return <><pre className="mail-file-text" tabIndex={0}>{shown.text}</pre>{shown.cut && <p className="ui-muted">This is the start of a long file. Download it to see the rest.</p>}</>;
  if (shown.pdf) return <iframe className="mail-file-page" src={shown.url!} title={file.name} />;
  // eslint-disable-next-line @next/next/no-img-element -- a private file, already fetched
  return <img className="mail-file-picture" src={shown.url!} alt={file.name} onError={() => setShown({ state: "failed", why: "This picture is damaged. Download it to try another program." })} />;
}

/** Looks at the files of an email one after another, with the arrow keys too. */
export function FilePreview({ messageId, files, at, onMove, onClose }: { messageId: string; files: MailAttachment[]; at: number; onMove: (at: number) => void; onClose: () => void }) {
  const file = files[at]!;
  const many = files.length > 1;
  const href = fileHref(messageId, file.id);
  useEffect(() => {
    if (!many) return;
    const onKey = (event: KeyboardEvent) => {
      const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (by === 0 || event.metaKey || event.ctrlKey || event.altKey || (event.target as HTMLElement | null)?.tagName === "PRE") return;
      event.preventDefault();
      onMove((at + by + files.length) % files.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [many, at, files.length, onMove]);
  return (
    <Dialog
      open onClose={onClose} size="lg" className="mail-file" title={<bdi style={{ overflowWrap: "anywhere" }}>{file.name}</bdi>}
      description={[many ? `${at + 1} of ${files.length}` : "", file.size > 0 ? formatBytes(file.size) : ""].filter(Boolean).join(" · ") || undefined}
      footer={
        <Row gap={2} style={{ width: "100%" }}>
          {many && <><IconButton icon="chevron-left" label="Previous file" onClick={() => onMove((at - 1 + files.length) % files.length)} /><IconButton icon="chevron-right" label="Next file" onClick={() => onMove((at + 1) % files.length)} /></>}
          <Grow />
          <DownloadButton filename={file.name} href={href}>Download</DownloadButton>
          <Button variant="primary" onClick={onClose}>Done</Button>
        </Row>
      }
    >
      <div className="mail-file-stage"><Look key={file.id} href={`${href}?view=1`} file={file} /></div>
    </Dialog>
  );
}
