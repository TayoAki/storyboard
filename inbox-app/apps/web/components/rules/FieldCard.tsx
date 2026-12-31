"use client";

import { canLimit, checkValue, MAX_ALLOWED, type FieldKind } from "@app/core";
import type { FieldReport } from "@app/db";
import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Card, Checkbox, DateTime, Grow, Row, Stack, TagInput, useApi, useToast } from "@/components/ui";
import { ACTION_LABEL, showParts } from "@/lib/labels";

const SHOWN = 12;
const times = (count: number) => (count === 1 ? "once" : `${count} times`);

/** One field of one rule: the values the AI wrote, with corrections, and the list it may choose from. */
export function FieldCard({ report }: { report: FieldReport }) {
  const kind = report.kind as FieldKind;
  const editable = Boolean(report.ruleId) && report.current && canLimit(kind);
  const [allowed, setAllowed] = useState(report.allowed);
  const [all, setAll] = useState(false);
  const api = useApi();
  const toast = useToast();
  const has = (value: string) => allowed.some((other) => other.toLowerCase() === value.toLowerCase());
  const changed = [...allowed].sort().join("\n") !== [...report.allowed].sort().join("\n");
  const values = all ? report.values : report.values.slice(0, SHOWN);

  async function save(next: string[]) {
    const result = await api.run("/api/rules/fields", { method: "PUT", body: { ruleId: report.ruleId, type: report.type, param: report.param, template: report.template, allowed: next } });
    if (!result.ok) return void toast.error("Could not save the list", result.error);
    setAllowed(next);
    toast.success(next.length ? "The AI now chooses from your list" : "The AI may write any name again");
  }

  return (
    <Card
      title={report.ruleId ? <Link href={`/rules/${report.ruleId}`}>{report.ruleName}</Link> : `${report.ruleName} (deleted)`}
      description={<span style={{ overflowWrap: "anywhere" }}>{ACTION_LABEL[report.type] ?? report.type}: “{showParts(report.template)}”. Filled in {times(report.total)}, corrected {report.corrected === 0 ? "never" : times(report.corrected)}.</span>}
      actions={report.allowed.length > 0 ? <Badge tone="good">Limited to {report.allowed.length}</Badge> : !report.current ? <Badge>No longer in the rule</Badge> : undefined}
    >
      <Stack gap={4}>
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "var(--s-3)" }}>
          {values.map((entry) => (
            <li key={entry.value ?? "(none)"}>
              <Row gap={3} align="start">
                <Grow style={{ flexBasis: 200 }}>
                  {entry.value === null ? (
                    <span className="ui-muted">Nothing usable. Last reason: {entry.problem}.</span>
                  ) : editable && checkValue(kind === "category" ? "label" : kind, entry.value).ok ? (
                    <Checkbox label={<strong style={{ overflowWrap: "anywhere" }}>{entry.value}</strong>} checked={has(entry.value)} onChange={(event) => setAllowed(event.target.checked ? [...allowed, entry.value!] : allowed.filter((other) => other.toLowerCase() !== entry.value!.toLowerCase()))} />
                  ) : (
                    <strong style={{ overflowWrap: "anywhere" }}>{entry.value}</strong>
                  )}
                  {entry.changedTo.length > 0 && <div className="ui-muted" style={{ overflowWrap: "anywhere" }}>You changed it to {entry.changedTo.map((value) => `“${value}”`).join(", ")}</div>}
                </Grow>
                <span className="ui-muted">{times(entry.used)}{entry.corrected > 0 && `, corrected ${times(entry.corrected)}`}</span>
                <Link href={`/activity/${entry.lastDecisionId}`}><DateTime value={entry.lastAt} /></Link>
              </Row>
            </li>
          ))}
        </ul>
        {report.values.length > SHOWN && <Row><Button size="sm" variant="ghost" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${report.values.length}`}</Button></Row>}
        {editable && (
          <Stack gap={2}>
            <strong>Only allow these values</strong>
            <span className="ui-muted">Tick values above, or type more. With a list, the AI must choose one of them, or nothing is done. An empty list lets it write any {kind === "category" ? "category of yours" : "name"}.</span>
            <TagInput aria-label="Allowed values" value={allowed} onChange={setAllowed} max={MAX_ALLOWED} placeholder="Acme" />
            <Row gap={2}>
              <Button size="sm" variant="primary" disabled={!changed} loading={api.busy} onClick={() => void save(allowed)}>Save the list</Button>
              {report.allowed.length > 0 && <Button size="sm" disabled={api.busy} onClick={() => void save([])}>Remove the limit</Button>}
            </Row>
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
