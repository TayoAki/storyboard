"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  Alert, Badge, Button, ButtonGroup, Card, DateTime, Drawer, EmptyState, FilterBar, Grid, Grow, ProgressBar, Row, SearchInput, SimpleTable,
  Stack, StatCard, Table, useApi, useConfirm, useToast, type Column,
} from "@/components/ui";
import { BackfillPanel } from "./BackfillPanel";
import { ResultDetail } from "./ResultDetail";
import { HOW, inProgress, number, OUTCOME, outcomeOf, plural, RUN_STATUS, rulesLabel, rulesOf, stuckInQueue, whatLabel, WORKER_HINT, type ResultRow, type RunDetail } from "./types";
import { useRun } from "./useRun";

type Filter = "all" | "matched" | "several" | "not_matched" | "ask" | "later";
const FILTERS: { id: Filter; label: string; test: (row: ResultRow) => boolean }[] = [
  { id: "all", label: "All", test: () => true },
  { id: "matched", label: "Matched", test: (row) => row.matched },
  { id: "several", label: "Several rules", test: (row) => row.matches.length > 1 },
  { id: "not_matched", label: "Not matched", test: (row) => !row.matched },
  { id: "ask", label: "Would ask first", test: (row) => outcomeOf(row) === "ask" },
  { id: "later", label: "Would run later", test: (row) => row.actions.some((action) => action.delayMinutes && action.verdict !== "skip") },
];

const columns: Column<ResultRow>[] = [
  {
    key: "subject", header: "Email", sortable: true,
    cell: (row) => (
      <>
        <strong>{row.subject || "(no subject)"}</strong>
        <div className="ui-muted">{row.fromEmail}</div>
      </>
    ),
  },
  { key: "receivedAt", header: "Received", sortable: true, nowrap: true, cell: (row) => (row.receivedAt ? <DateTime value={row.receivedAt} /> : "Typed in") },
  { key: "ruleName", header: "Rules", sortable: true, cell: (row) => rulesOf(row).join(", ") || <span className="ui-muted">None</span> },
  {
    key: "source", header: "How it matched", sortable: true,
    cell: (row) => (row.matches.length > 1 ? [...new Set(row.matches.map((match) => HOW[match.source] ?? match.source))].join(", ") : row.source ? `${HOW[row.source]}${row.source === "model" && row.confidence !== null ? `, ${Math.round(row.confidence * 100)}% sure` : ""}` : ""),
  },
  {
    key: "outcome", header: "Result", sortable: true, sortValue: (row) => OUTCOME[outcomeOf(row)].label,
    cell: (row) => (
      <Row gap={1}>
        <Badge tone={OUTCOME[outcomeOf(row)].tone}>{OUTCOME[outcomeOf(row)].label}</Badge>
        {row.actions.some((action) => action.delayMinutes && action.verdict !== "skip") && <Badge icon="clock">Some later</Badge>}
        {row.hadDecision && <Badge tone="info">Already handled</Badge>}
      </Row>
    ),
  },
  { key: "tokens", header: "AI tokens", sortable: true, align: "right", sortValue: (row) => row.tokensIn + row.tokensOut, cell: (row) => (row.modelCalls ? number(row.tokensIn + row.tokensOut) : "0") },
];

/** A dry run: live progress, totals, the filterable results table, one result in full, and backfill. */
export function RunView({ initial }: { initial: RunDetail }) {
  const router = useRouter();
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  const { detail: live, gone, refresh } = useRun(initial.run.id, initial);
  const detail = live ?? initial;
  const { run, results, ruleTotals } = detail;
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const shown = useMemo(() => {
    const test = FILTERS.find((item) => item.id === filter)!.test;
    const needle = query.trim().toLowerCase();
    return results.filter((row) => test(row) && (!needle || `${row.subject} ${row.fromEmail} ${rulesOf(row).join(" ")}`.toLowerCase().includes(needle)));
  }, [results, filter, query]);
  const open = results.find((row) => row.id === openId) ?? null;
  const status = RUN_STATUS[run.status] ?? RUN_STATUS.queued!;
  const { totals } = run;
  const tokens = totals.tokensIn + totals.tokensOut;

  async function remove() {
    const ok = await confirm({ title: "Delete this run?", message: "Its results are removed. Your mailbox and your rules are not affected, and anything already applied stays applied.", confirmLabel: "Delete run", danger: true });
    if (!ok) return;
    const result = await api.run(`/api/lab/runs/${run.id}`, { method: "DELETE", refresh: false });
    if (!result.ok) return toast.error("Could not delete the run", result.error);
    toast.success("Run deleted");
    router.push("/lab");
  }

  if (gone) return <EmptyState icon="trash" title="This run was deleted" description="Start a new one from the Test lab." />;

  return (
    <Stack gap={6}>
      <Card>
        <Row align="start" gap={3}>
          <Grow style={{ flexBasis: 260 }}>
            <Row gap={2}>
              <strong>{whatLabel(run)}</strong>
              <Badge tone={status.tone}>{status.label}</Badge>
            </Row>
            <div className="ui-muted">
              {rulesLabel(run)} · started <DateTime value={run.createdAt} />
            </div>
          </Grow>
          <Button size="sm" variant="danger" icon="trash" loading={api.busy} onClick={remove}>
            {inProgress(run) ? "Stop and delete" : "Delete run"}
          </Button>
        </Row>
        {inProgress(run) && (
          <div style={{ marginTop: "var(--s-4)" }}>
            <ProgressBar label={run.status === "queued" ? "Waiting to start" : `Checked ${number(totals.checked)} of ${plural(run.total, "email")}`} value={run.status === "queued" || run.total === 0 ? undefined : totals.checked} max={run.total || 1} />
          </div>
        )}
      </Card>

      {stuckInQueue(run) && <Alert tone="warn" title="Still waiting to start">{WORKER_HINT}</Alert>}
      {run.status === "failed" && <Alert tone="bad" title="The dry run stopped">{run.error ?? "Something went wrong."} Results so far are shown below.</Alert>}
      {run.ruleWasOff && <Alert tone="info" title={`“${run.ruleName}” was off`}>This dry run treated it as on, to show what it would do. The rule itself was not changed.</Alert>}

      <Grid min={180}>
        <StatCard label="Emails checked" value={number(totals.checked)} hint={totals.alreadyHandled > 0 ? `${number(totals.alreadyHandled)} already handled` : "Nothing was changed"} />
        <StatCard label="Matched a rule" value={number(totals.matched)} hint={`${number(totals.checked - totals.matched - totals.errors)} did not match`} />
        <StatCard label="Would ask first" value={number(totals.wouldAsk)} hint={`${number(totals.wouldRun)} would run on their own`} />
        <StatCard label="AI tokens used" value={number(tokens)} hint={totals.aiEmails === 0 ? "No email needed the AI" : `${plural(totals.aiEmails, "email")} needed the AI, ${plural(totals.modelCalls, "call")}`} />
      </Grid>

      {totals.errors > 0 && <Alert tone="warn" title={`${plural(totals.errors, "email")} could not be checked`}>Open one in the table to see why. They are counted as not matched.</Alert>}

      {run.kind === "recent" && (
        <Card flush title="By rule" description={`${tokens > 0 ? `Applying your rules to these emails for real would use about the same AI: ${number(tokens)} tokens.` : "No AI was needed, so applying these rules to the same emails would use none either."}${results.some((row) => row.matches.length > 1) ? " An email several rules matched counts for each of them." : ""}`}>
          <SimpleTable
            caption="Totals for each rule"
            columns={[{ header: "Rule" }, { header: "Matched", align: "right" }, { header: "Would run", align: "right" }, { header: "Would ask first", align: "right" }, { header: "Actions later", align: "right" }, { header: "Actions left out", align: "right" }, { header: "AI tokens", align: "right" }]}
            rows={ruleTotals.map((rule) => ({ key: rule.ruleId ?? rule.ruleName, cells: [rule.ruleName, number(rule.matched), number(rule.wouldRun), number(rule.wouldAsk), number(rule.delayed), number(rule.dropped), number(rule.tokens)] }))}
            empty={<EmptyState compact title={inProgress(run) ? "No matches yet" : "No email matched a rule"} />}
          />
        </Card>
      )}

      <BackfillPanel detail={detail} onChanged={refresh} />

      <Stack gap={3}>
        <FilterBar label="Filter results">
          <div style={{ maxWidth: "100%", overflowX: "auto" }}>
          <ButtonGroup label="Show">
            {FILTERS.map((item) => (
              <Button key={item.id} size="sm" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
                {item.label} ({number(results.filter(item.test).length)})
              </Button>
            ))}
          </ButtonGroup>
          </div>
          <SearchInput aria-label="Search by sender, subject or rule" placeholder="Search sender, subject or rule" value={query} onChange={setQuery} />
        </FilterBar>
        <Card flush>
          <Table
            caption="Dry run results"
            columns={columns}
            rows={shown}
            rowKey={(row) => row.id}
            defaultSort={{ key: "receivedAt", direction: "desc" }}
            onRowClick={(row) => setOpenId(row.id)}
            rowActions={(row) => <Button size="sm" onClick={() => setOpenId(row.id)}>Details</Button>}
            empty={<EmptyState compact icon="filter" title={results.length === 0 ? (inProgress(run) ? "Results appear here as emails are checked" : "No emails were found in the mailbox") : "No results match this filter"} />}
          />
        </Card>
      </Stack>

      <Drawer open={open !== null} onClose={() => setOpenId(null)} title={open?.subject || "(no subject)"} description="What your rules would do with this email, and why.">
        {open && <ResultDetail result={open} />}
      </Drawer>
    </Stack>
  );
}
