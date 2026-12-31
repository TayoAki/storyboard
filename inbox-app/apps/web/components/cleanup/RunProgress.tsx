"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Alert, apiRequest, Badge, Button, Card, Collapsible, ProgressBar, Row, Stack, useApi, useConfirm, useToast } from "@/components/ui";
import { RunItems } from "./RunItems";
import type { RunItemView, RunView } from "./types";
import { conversations, count, isRunActive, RUN_STATUS, runCounts } from "./words";

type Verb = "pause" | "resume" | "cancel" | "undo";

/** Pause, resume, cancel and undo for one run. Shows only what applies to its state. */
export function RunControls({ run, size = "md", onChange }: { run: Pick<RunView, "id" | "status" | "undoable" | "pauseRequested" | "cancelRequested" | "toUndo">; size?: "sm" | "md"; onChange?: () => void }) {
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  async function send(verb: Verb) {
    const result = await api.run(`/api/cleanup/runs/${run.id}`, { body: { do: verb } });
    if (!result.ok) toast.error("That did not work", result.error);
    onChange?.();
  }
  const working = run.status === "queued" || run.status === "running";
  return (
    <Row gap={2}>
      {working && <Button size={size} icon="clock" loading={api.busy} disabled={run.pauseRequested || run.cancelRequested} onClick={() => send("pause")}>{run.pauseRequested ? "Pausing after this batch…" : "Pause"}</Button>}
      {run.status === "paused" && <Button size={size} variant="primary" icon="arrow-right" loading={api.busy} onClick={() => send("resume")}>Resume</Button>}
      {(working || run.status === "paused") && (
        <Button
          size={size}
          icon="close"
          disabled={run.cancelRequested}
          onClick={async () => {
            if (await confirm({ title: "Cancel this cleanup?", message: "It stops after the batch it is on. What was already changed stays changed until you undo it.", confirmLabel: "Cancel the cleanup", cancelLabel: "Keep going" })) await send("cancel");
          }}
        >
          {run.cancelRequested ? "Cancelling after this batch…" : "Cancel"}
        </Button>
      )}
      {run.undoable && (
        <Button
          size={size}
          icon="undo"
          loading={api.busy}
          onClick={async () => {
            const message = `Puts ${conversations(run.toUndo)} back exactly as they were: back in the inbox, labels and unread marks restored.${run.status === "paused" ? " The paused cleanup ends." : ""}`;
            if (await confirm({ title: "Undo this whole cleanup?", message, confirmLabel: "Undo" })) await send("undo");
          }}
        >
          Undo
        </Button>
      )}
    </Row>
  );
}

const PROBLEM: Record<string, { title: string; tone: "bad" | "warn" }> = {
  failed: { title: "Could not be changed", tone: "bad" },
  undo_failed: { title: "Could not be put back", tone: "bad" },
  skipped: { title: "Skipped, because they changed after the preview", tone: "warn" },
};

/** Live progress of one run, its controls, and every conversation that was skipped or failed, with the reason. `browse` adds the full list. */
export function RunProgress({ initialRun, initialProblems, browse }: { initialRun: RunView; initialProblems: RunItemView[]; browse?: boolean }) {
  const router = useRouter();
  const [run, setRun] = useState(initialRun);
  const [problems, setProblems] = useState(initialProblems);
  const [nonce, setNonce] = useState(0);
  const active = isRunActive(run.status);
  const latest = useRef(initialRun.status);

  useEffect(() => {
    latest.current = initialRun.status;
    setRun(initialRun);
    setProblems(initialProblems);
  }, [initialRun, initialProblems]);

  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      const result = await apiRequest<{ run: RunView; problems: RunItemView[] }>(`/api/cleanup/runs/${initialRun.id}`, { method: "GET" });
      if (stopped || !result.ok) return;
      const wasActive = isRunActive(latest.current);
      latest.current = result.data.run.status;
      setRun(result.data.run);
      if (wasActive && !isRunActive(result.data.run.status)) router.refresh(); // the rest of the page shows the outcome too
      setProblems(result.data.problems);
    };
    if (nonce > 0) void tick();
    if (!active) return () => { stopped = true; };
    const timer = setInterval(tick, 1200);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [initialRun.id, active, nonce, router]);

  const status = RUN_STATUS[run.status];
  const undoing = run.status === "undoing";
  const undoTotal = run.toUndo + run.undone;
  return (
    <Stack gap={4}>
      <Card>
        <Stack gap={3}>
          <Row justify="between" gap={3}>
            <Badge tone={status.tone} dot>{status.label}</Badge>
            <RunControls run={run} onChange={() => setNonce((value) => value + 1)} />
          </Row>
          {undoing ? (
            <ProgressBar label={`Putting back: ${count(run.undone)} of ${count(undoTotal)} conversations`} value={run.undone} max={Math.max(1, undoTotal)} />
          ) : (
            <ProgressBar label={`${count(run.processed)} of ${count(run.total)} conversations dealt with`} value={run.processed} max={Math.max(1, run.total)} tone={run.status === "paused" ? "warn" : undefined} />
          )}
          <div>{runCounts(run)}</div>
          {run.previewed > run.total && run.status !== "held" && <div className="ui-muted">The preview matched {count(run.previewed)}; this run was limited to the {count(run.total)} oldest.</div>}
          {run.status === "paused" && <Alert tone="warn" title="Paused">{run.note ?? "Nothing more changes until you resume. You can also cancel, or undo what was done so far."}</Alert>}
          {run.status !== "paused" && run.note && <Alert tone={run.status === "held" || run.status === "failed" ? "warn" : "info"}>{run.note}</Alert>}
          {run.undoNote && <Alert tone="bad" title="Not everything was put back">{run.undoNote}</Alert>}
          {run.status === "undone" && <Alert tone="good" title="Everything was put back">Each conversation this cleanup changed is as it was before. Mail that was already archived or read was never touched, so there was nothing to restore for it.</Alert>}
          {active && <div className="ui-muted">This page follows the worker. You can leave it; the cleanup carries on.</div>}
        </Stack>
      </Card>

      {(["failed", "undo_failed", "skipped"] as const).map((kind) => {
        const rows = problems.filter((item) => item.status === kind);
        if (rows.length === 0) return null;
        const total = kind === "failed" ? run.failed : kind === "undo_failed" ? run.undoFailed : run.skipped;
        return (
          <Card key={kind} tone={PROBLEM[kind]!.tone}>
            <Collapsible title={`${PROBLEM[kind]!.title} (${count(total)})`} defaultOpen={kind !== "skipped" || rows.length <= 10}>
              <Stack gap={2}>
                {rows.map((item) => (
                  <div key={item.position} style={{ overflowWrap: "anywhere" }}>
                    <strong>{item.subject || "(no subject)"}</strong> <span className="ui-muted">from {item.sender || "unknown"}</span>
                    <div className="ui-muted">{item.detail ?? "No reason was recorded."}</div>
                  </div>
                ))}
                {total > rows.length && <div className="ui-muted">Showing the first {count(rows.length)}.</div>}
              </Stack>
            </Collapsible>
          </Card>
        );
      })}
      {browse && run.total > 0 && <RunItems run={run} />}
    </Stack>
  );
}
