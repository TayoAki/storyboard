"use client";

import type { ActivityRow } from "@app/db";
import { useEffect, useState } from "react";
import { apiRequest, Badge, Button, DateTime, Grow, Icon, LinkButton, Row, useToast } from "@/components/ui";
import { WrongChoice } from "./WrongChoice";
import { MatchedRules } from "./MatchedRules";
import { actionList, actionText, howMatched, plural, StatusBadge, statusText } from "./shared";
import { undoAllMessage, type UndoAllResponse } from "./undo";

type Props = { row: ActivityRow; open: boolean; onToggle: () => void; onChanged: () => void; timeOnly: boolean };

/** One email in the Activity list: a summary line that opens to show each action, with undo. */
export function ActivityRowItem({ row, open, onToggle, onChanged, timeOnly }: Props) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const undoable = row.actions.filter((action) => action.undoable);
  const panelId = `activity-${row.id}`;

  const undo = async (actionId: string) => {
    setBusy(actionId);
    const result = await apiRequest(`/api/actions/${actionId}/undo`);
    setBusy(null);
    if (result.ok) toast.success("Undo requested", "It will be reversed in a moment.");
    else toast.error("Could not undo", result.error);
    onChanged();
  };

  const undoAll = async () => {
    setBusy("all");
    const result = await apiRequest<UndoAllResponse>(`/api/decisions/${row.id}/undo-all`);
    setBusy(null);
    if (result.ok) {
      const message = undoAllMessage(result.data);
      toast({ title: message.title, description: message.description, tone: message.tone });
    } else toast.error("Could not undo", result.error);
    onChanged();
  };

  return (
    <li className="act-row" data-open={open}>
      <button type="button" className="act-row-head" aria-expanded={open} aria-controls={panelId} onClick={onToggle}>
        <Icon name="chevron-right" size={16} className="act-chevron" />
        <span className="act-row-main">
          <span className="act-row-title">{row.subject || "(no subject)"}</span>
          <span className="act-row-meta">
            {row.from_email} · {timeOnly ? <LocalTime value={row.created_at} /> : <DateTime value={row.created_at} />}
          </span>
          <span className="act-row-meta act-row-detail">
            {howMatched(row)}
            {row.actions.length > 0 && ` · ${actionList(row.actions.filter((action) => action.status !== "skipped" || row.actions.length === 1))}`}
          </span>
        </span>
        <span className="act-row-side">
          {undoable.length > 0 && (
            <Badge tone="info" icon="undo">
              Can undo
            </Badge>
          )}
          <StatusBadge status={row.status} />
        </span>
      </button>
      {open && (
        <div className="act-row-body" id={panelId}>
          <div className="act-row-meta" style={{ marginBottom: "var(--s-2)" }}>{row.matches.length > 0 ? <MatchedRules matches={row.matches} /> : `No rule. ${row.reason}`}</div>
          {row.actions.length === 0 ? (
            <p className="ui-muted">Nothing was done to this email.</p>
          ) : (
            <ul className="act-actions">
              {row.actions.map((action) => (
                <li key={action.id} className="act-action">
                  <Grow>
                    {actionText(action)} <Badge tone={action.status === "applied" ? "good" : action.status === "failed" || action.status === "unknown" ? "bad" : action.status === "awaiting_approval" ? "warn" : "neutral"}>{statusText(action.status)}</Badge>{" "}
                    <span className="ui-muted">
                      {action.status === "scheduled" && action.run_at ? <>Runs <DateTime value={action.run_at} /></> : (action.error ?? action.policy_reason)}
                      {row.matches.length > 1 && action.rule_name && ` · asked for by “${action.rule_name}”`}
                    </span>
                  </Grow>
                  {action.status === "scheduled" && (
                    <LinkButton size="sm" href={`/scheduled/${action.id}`} icon="clock">
                      Change
                    </LinkButton>
                  )}
                  {action.undoable && (
                    <Button size="sm" icon="undo" loading={busy === action.id} disabled={busy !== null} onClick={() => undo(action.id)}>
                      Undo
                    </Button>
                  )}
                  {action.status === "applied" && !action.undoable && action.tier === 2 && <span className="ui-muted">Sent, cannot be undone</span>}
                </li>
              ))}
            </ul>
          )}
          <Row gap={2} style={{ marginTop: "var(--s-3)" }}>
            {undoable.length > 1 && (
              <Button size="sm" icon="undo" loading={busy === "all"} disabled={busy !== null} onClick={undoAll}>
                Undo all {plural(undoable.length, "action")}
              </Button>
            )}
            {row.status === "awaiting_approval" && (
              <LinkButton size="sm" href="/review" icon="check-circle">
                Review
              </LinkButton>
            )}
            {row.status === "failed" && (
              <LinkButton size="sm" href="/failures" icon="alert">
                See what failed
              </LinkButton>
            )}
            <WrongChoice decisionId={row.id} onDone={onChanged} />
            <LinkButton size="sm" variant="ghost" href={`/activity/${row.id}`} iconEnd="arrow-right">
              Full story
            </LinkButton>
          </Row>
        </div>
      )}
    </li>
  );
}

/** Just the time of day, in the reader's time zone (the day is in the group heading). */
function LocalTime({ value }: { value: string }) {
  // UTC until the page has loaded (the server does not know the reader's zone), then local.
  const [local, setLocal] = useState(false);
  useEffect(() => setLocal(true), []);
  const text = new Intl.DateTimeFormat("en", { timeStyle: "short", timeZone: local ? undefined : "UTC" }).format(new Date(value));
  return <time dateTime={value}>{local ? text : `${text} UTC`}</time>;
}
