"use client";

import { CLEANUP_RUN_CAP, describeCleanupCriteria, type CleanupAction } from "@app/core";
import { useRouter } from "next/navigation";
import { Alert, Button, Dialog, Row, Stack, useApi, useDisclosure, useToast } from "@/components/ui";
import { ActionPicker, actionComplete } from "./ActionPicker";
import type { BreakdownView, ScanView } from "./types";
import { actionSentence, conversations, count, LIMITS } from "./words";

/** Choose what to do with a finished preview, then confirm a dialog that states the exact count. */
export function RunStarter({ scan, breakdown, action, onActionChange, labels, blocked }: { scan: ScanView; breakdown: BreakdownView | null; action: CleanupAction; onActionChange: (next: CleanupAction) => void; labels: string[]; blocked: string | null }) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const dialog = useDisclosure();
  const total = Math.min(scan.matched, CLEANUP_RUN_CAP);
  const capped = scan.matched > total;
  const already = !breakdown || action.kind === "archive_label" ? 0 : action.kind === "mark_read" ? breakdown.alreadyRead : breakdown.alreadyArchived;

  async function run() {
    const result = await api.run<{ runId: string }>("/api/cleanup/runs", { body: { scanId: scan.id, action, expectedCount: total }, refresh: false });
    if (!result.ok) return toast.error("The cleanup did not start", result.error);
    dialog.onClose();
    router.push(`/cleanup/${result.data.runId}`);
  }

  return (
    <Stack gap={4}>
      <ActionPicker value={action} onChange={onActionChange} labels={labels} />
      {blocked && <Alert tone="warn">{blocked}</Alert>}
      {capped && !blocked && (
        <Alert tone="info" title={`This run will do the ${count(total)} oldest`}>
          {LIMITS.run}
        </Alert>
      )}
      {already > 0 && !blocked && <div className="ui-muted">{conversations(already)} of the {count(scan.matched)} {already === 1 ? "is" : "are"} already {action.kind === "mark_read" ? "read" : "archived"}. Nothing changes for {already === 1 ? "it" : "them"}.</div>}
      <Row>
        <Button variant="primary" icon={action.kind === "mark_read" ? "check" : "archive"} disabled={Boolean(blocked) || !actionComplete(action)} onClick={dialog.onOpen}>
          {actionSentence(action, total)}…
        </Button>
        <span className="ui-muted">Nothing is deleted. One click puts it all back.</span>
      </Row>

      <Dialog
        open={dialog.open}
        onClose={dialog.onClose}
        title={`${actionSentence(action, total)}?`}
        footer={
          <>
            <Button onClick={dialog.onClose} data-autofocus>Cancel</Button>
            <Button variant="primary" loading={api.busy} onClick={run}>{actionSentence(action, total)}</Button>
          </>
        }
      >
        <Stack gap={3}>
          <div>{describeCleanupCriteria(scan.criteria)}</div>
          <ul style={{ margin: 0, paddingLeft: "var(--s-5)", display: "grid", gap: "var(--s-2)" }}>
            <li>
              Exactly <strong>{conversations(total)}</strong> from the preview{capped ? `, the oldest of the ${count(scan.matched)} that match` : ""}. Mail that arrives from now on is not included.
            </li>
            {already > 0 && <li>{conversations(already)} of the {count(scan.matched)} that match {already === 1 ? "is" : "are"} already {action.kind === "mark_read" ? "read" : "archived"}, so nothing changes for {already === 1 ? "it" : "them"}.</li>}
            <li>Each one is checked again just before it is changed. Any that no longer match (new mail, a star, a reply) are skipped and listed.</li>
            <li>Nothing is deleted. You can pause or cancel between batches of 100, and Undo puts every conversation back as it was.</li>
          </ul>
        </Stack>
      </Dialog>
    </Stack>
  );
}
