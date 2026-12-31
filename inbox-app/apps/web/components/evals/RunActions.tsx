"use client";

import type { EvalRunStatus } from "@app/db";
import { useRouter } from "next/navigation";
import { Button, DownloadButton, LinkButton, Row, useApi, useConfirm, useToast } from "@/components/ui";

type Props = { id: string; status: EvalRunStatus; canContinue: boolean; hasResults: boolean };

export function RunActions({ id, status, canContinue, hasResults }: Props) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const moving = status === "queued" || status === "running" || status === "estimating";

  async function act(action: "start" | "cancel", done: string) {
    const result = await api.run(`/api/evals/${id}`, { body: { action } });
    if (result.ok) toast.success(done);
    else toast.error("That did not work", result.error);
  }
  async function remove() {
    if (!(await confirm({ title: "Delete this run?", message: "Its results are deleted too. This cannot be undone.", confirmLabel: "Delete", danger: true }))) return;
    const result = await api.run(`/api/evals/${id}`, { method: "DELETE", refresh: false });
    if (!result.ok) return void toast.error("Could not delete the run", result.error);
    toast.success("Run deleted");
    router.push("/evals");
    router.refresh();
  }

  return (
    <Row>
      {status === "ready" && <Button variant="primary" loading={api.busy} onClick={() => act("start", "Run started")}>Start the run</Button>}
      {canContinue && <Button variant="primary" loading={api.busy} onClick={() => act("start", "Run continued")}>{status === "done" ? "Try the failed cases again" : "Continue"}</Button>}
      {moving && <Button loading={api.busy} onClick={() => act("cancel", "Run stopped")}>Stop</Button>}
      {hasResults && <LinkButton href={`/evals/compare?a=${id}`}>Compare</LinkButton>}
      {hasResults && <DownloadButton filename="eval-run.json" href={`/api/evals/${id}/export`}>Download</DownloadButton>}
      {!moving && <Button icon="trash" onClick={remove} loading={api.busy}>Delete</Button>}
    </Row>
  );
}
