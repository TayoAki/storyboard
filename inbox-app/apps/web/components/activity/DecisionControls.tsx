"use client";

import type { DetailAction } from "@app/db";
import { useState } from "react";
import { ScheduledControls } from "@/components/scheduled/ScheduledControls";
import { describePlan } from "@/components/scheduled/text";
import { Alert, Badge, Button, Card, DateTime, Grow, LinkButton, Row, Stack, useApi, useConfirm, useToast } from "@/components/ui";
import { actionText, plural, statusText, toneOf } from "./shared";
import { undoAllMessage, type UndoAllResponse } from "./undo";
import "./activity.css";

type BulkResponse = { results: { id: string; ok: boolean; message?: string; runAt?: string }[] };

/** What was done to one email, with the buttons that apply now: undo, undo everything, approve, reject. */
export function DecisionControls({ decisionId, actions, sender, severalRules }: { decisionId: string; actions: DetailAction[]; sender: string; severalRules: boolean }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  const [undoResult, setUndoResult] = useState<UndoAllResponse | null>(null);
  const undoable = actions.filter((action) => action.status === "applied" && action.has_inverse && !action.undone_at);

  const run = async (key: string, work: () => Promise<void>) => {
    setBusy(key);
    await work();
    setBusy(null);
  };

  const undo = (action: DetailAction) =>
    run(action.id, async () => {
      const result = await api.run(`/api/actions/${action.id}/undo`);
      if (result.ok) toast.success("Undo requested", "It will be reversed in a moment.");
      else toast.error("Could not undo", result.error);
    });

  const undoAll = () =>
    run("all", async () => {
      const result = await api.run<UndoAllResponse>(`/api/decisions/${decisionId}/undo-all`);
      if (!result.ok) return void toast.error("Could not undo", result.error);
      setUndoResult(result.data);
      const message = undoAllMessage(result.data);
      toast({ title: message.title, tone: message.tone });
    });

  const decide = (action: DetailAction, decision: "approve" | "reject") =>
    run(`${action.id}:${decision}`, async () => {
      if (decision === "approve" && action.tier >= 2) {
        const to = action.type === "reply" ? sender : action.params.to;
        const ok = await confirm({
          title: `Send this email to ${to}?`,
          message: `${actionText(action)}. Once sent it cannot be undone. To read or edit the text first, open the Review queue.`,
          confirmLabel: "Approve and send",
        });
        if (!ok) return;
      }
      const result = await api.run<BulkResponse>("/api/approvals/bulk", { body: { items: [{ id: action.id, decision }] } });
      const item = result.ok ? result.data.results[0] : null;
      if (item?.ok) toast.success(decision === "approve" ? "Approved" : "Rejected", decision === "approve" ? (item.runAt ? `It will run ${new Date(item.runAt).toLocaleString()}.` : "It will run in a moment.") : "It will not run.");
      else toast.error("That did not work", item?.message ?? (result.ok ? undefined : result.error));
    });

  return (
    <Card
      title="What was done"
      actions={
        undoable.length > 0 && (
          <Button size="sm" icon="undo" loading={busy === "all"} disabled={busy !== null} onClick={undoAll}>
            Undo everything reversible ({undoable.length})
          </Button>
        )
      }
    >
      <Stack gap={3}>
        {undoResult && (
          <Alert tone={undoResult.notUndone.length > 0 ? "warn" : "good"} title={undoAllMessage(undoResult).title}>
            {undoResult.requested.length > 0 && <div>Being reversed: {undoResult.requested.map(actionText).join(", ")}.</div>}
            {undoResult.notUndone.length > 0 && (
              <ul style={{ margin: "var(--s-1) 0 0", paddingLeft: "var(--s-4)" }}>
                {undoResult.notUndone.map((item) => (
                  <li key={item.id}>
                    <strong>{actionText(item)}</strong> was left as is. {item.reason}
                  </li>
                ))}
              </ul>
            )}
            {undoResult.requested.length === 0 && undoResult.notUndone.length === 0 && <div>Everything reversible was already undone ({plural(undoResult.alreadyUndone, "action")}).</div>}
          </Alert>
        )}
        {actions.length === 0 && <p className="ui-muted">Nothing was done to this email.</p>}
        <ul className="act-actions">
          {actions.map((action) => (
            <li key={action.id} className="act-action" style={{ borderTop: action.position === actions[0]!.position ? 0 : undefined, paddingTop: action.position === actions[0]!.position ? 0 : undefined }}>
              <Grow>
                <strong>{actionText(action)}</strong> <Badge tone={toneOf(action.status)}>{statusText(action.status)}</Badge>
                <div className="ui-muted">
                  {action.error ?? action.policy_reason}
                  {severalRules && action.rule_name && ` · asked for by “${action.rule_name}”`}
                </div>
                {action.status === "scheduled" && action.run_at && (
                  <div className="ui-muted">
                    Runs <DateTime value={action.run_at} />. Set to run {describePlan(action.delay_minutes, action.cancel_if, "").trim()}.
                  </div>
                )}
                {action.status === "awaiting_approval" && action.delay_minutes > 0 && <div className="ui-muted">{describePlan(action.delay_minutes, action.cancel_if)}, counted from when you approve it.</div>}
              </Grow>
              <Row gap={2}>
                {action.status === "applied" && action.has_inverse && !action.undone_at && (
                  <Button size="sm" icon="undo" loading={busy === action.id} disabled={busy !== null} onClick={() => undo(action)}>
                    Undo
                  </Button>
                )}
                {action.status === "applied" && !action.has_inverse && action.tier >= 2 && <span className="ui-muted">Sent, cannot be undone</span>}
                {action.status === "applied" && !action.has_inverse && action.type === "add_to_digest" && <span className="ui-muted">Its digest was sent</span>}
                {action.status === "scheduled" && action.run_at && <ScheduledControls action={{ id: action.id, type: action.type, tier: action.tier, params: action.params, runAt: action.run_at, fromEmail: sender }} disabled={busy !== null} />}
                {action.status === "awaiting_approval" && (
                  <>
                    <Button size="sm" variant="primary" icon="check" loading={busy === `${action.id}:approve`} disabled={busy !== null} onClick={() => decide(action, "approve")}>
                      Approve
                    </Button>
                    <Button size="sm" variant="danger" loading={busy === `${action.id}:reject`} disabled={busy !== null} onClick={() => decide(action, "reject")}>
                      Reject
                    </Button>
                  </>
                )}
                {(action.status === "failed" || action.status === "unknown") && (
                  <LinkButton size="sm" href="/failures" icon="alert">
                    Sort it out
                  </LinkButton>
                )}
              </Row>
            </li>
          ))}
        </ul>
      </Stack>
    </Card>
  );
}
