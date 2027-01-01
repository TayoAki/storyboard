"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { actionChip, actionIcon } from "@/components/rules/action-chips";
import { Badge, Button, Dialog, EmptyState, ErrorState, Row, SearchInput, Skeleton, Switch, apiRequest, useApi, useDisclosure } from "@/components/ui";
import { senderNames, threadHref, type ThreadData, type ThreadPage, type ThreadRow } from "@/components/mail/types";
import { CustomTestForm } from "./CustomTestForm";
import { RecentRunForm } from "./RecentRunForm";
import { inProgress, outcomeOf, OUTCOME, rulesOf, stuckInQueue, WORKER_HINT, type RuleOption } from "./types";
import { useRun } from "./useRun";

/** The newest emails, each with a button that shows what the rules would do with it, or does it. */
export function TestList({ rules, sandbox }: { rules: RuleOption[]; sandbox: boolean }) {
  const [rows, setRows] = useState<ThreadRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [apply, setApply] = useState(false);
  const all = useDisclosure();
  const custom = useDisclosure();
  useEffect(() => {
    let wanted = true;
    setRows(null);
    setError(null);
    void apiRequest<ThreadPage>(`/api/mail/threads?${new URLSearchParams({ view: query ? "all" : "inbox", limit: "20", ...(query ? { q: query } : {}) })}`, { method: "GET" }).then((result) => {
      if (!wanted) return;
      if (result.ok) setRows(result.data.threads);
      else setError(result.error);
    });
    return () => { wanted = false; };
  }, [query]);
  return (
    <>
      <div className="rules-bar">
        <p className="ui-muted">{apply ? "The rules act for real on each email you pick. What can be undone still can be." : "See what your rules would do. Nothing is changed or sent."}</p>
        <Switch label="Really do it" checked={apply} onChange={(event) => setApply(event.target.checked)} />
      </div>
      <div className="rules-bar" style={{ marginBlock: "var(--s-3)" }}>
        <Row gap={2}><Button variant="primary" icon="eye" onClick={all.onOpen}>Test many</Button><Button icon="edit" onClick={custom.onOpen}>Write one</Button></Row>
        <div style={{ flex: "0 1 280px" }}><SearchInput aria-label="Search emails to test" placeholder="Search emails" value={text} onChange={setText} onSearch={(value) => setQuery(value.trim())} /></div>
      </div>
      {error ? <ErrorState title="Your mail could not be read" message={error} /> : !rows ? <Skeleton lines={8} /> : rows.length === 0 ? <EmptyState icon="inbox" title="No emails here" /> : (
        <ul className="test-list">{rows.map((row) => <TestRow key={row.threadId} row={row} apply={apply} />)}</ul>
      )}
      <Dialog open={all.open} onClose={all.onClose} title="Test many emails"><RecentRunForm rules={rules} sandbox={sandbox} /></Dialog>
      <Dialog open={custom.open} onClose={custom.onClose} title="Write an email to test" size="lg"><CustomTestForm rules={rules} /></Dialog>
    </>
  );
}

function TestRow({ row, apply }: { row: ThreadRow; apply: boolean }) {
  const api = useApi();
  const router = useRouter();
  const [runId, setRunId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);
  const wanted = useRef(false);
  const { detail } = useRun(runId, null, 700);
  const run = detail?.run;
  const result = detail?.results[0];
  const busy = api.busy || (runId !== null && (!run || inProgress(run)));

  async function test() {
    setProblem(null);
    setApplied(false);
    setRunId(null);
    wanted.current = apply;
    const thread = await apiRequest<ThreadData>(`/api/mail/threads/${encodeURIComponent(row.threadId)}`, { method: "GET" });
    const message = thread.ok ? [...thread.data.thread.messages].reverse().find((entry) => !entry.isOutbound) : null;
    if (!message) return setProblem(thread.ok ? "Nobody else wrote in this conversation." : thread.error);
    const started = await api.run<{ id: string }>("/api/lab/runs", { body: { kind: "message", messageId: message.id }, refresh: false });
    if (started.ok) setRunId(started.data.id);
    else setProblem(started.error);
  }
  // Asked to do it: once it is known what fits, the rules run as they would on a new email.
  useEffect(() => {
    if (!run || run.status !== "done" || !wanted.current || !result?.matched) return;
    wanted.current = false;
    void apiRequest(`/api/lab/runs/${run.id}/backfill`, { method: "POST" }).then((answer) => (answer.ok ? setApplied(true) : setProblem(result.hadDecision ? "Your rules have already handled this email." : answer.error)));
  }, [run, result]);

  return (
    <li>
      <div className="test-row">
        <div>
          <strong>{senderNames(row.participants)}</strong> <Link href={threadHref(row.threadId)}>{row.subject || "(no subject)"}</Link>
          <p>{row.snippet}</p>
        </div>
        <Button size="sm" variant={apply ? "primary" : "secondary"} icon={apply ? "check" : "eye"} loading={busy} onClick={() => void test()} aria-label={`${apply ? "Run the rules on" : "Test"} ${row.subject || "this email"}`}>{apply ? "Run" : "Test"}</Button>
      </div>
      <div aria-live="polite">
        {problem && <div className="test-result">{problem}</div>}
        {run && stuckInQueue(run) && <div className="test-result">{WORKER_HINT}</div>}
        {run?.status === "failed" && <div className="test-result">The test could not run. {run.error}</div>}
        {run?.status === "done" && result && (
          <div className="test-result">
            <Row gap={2}>
              <Badge tone={OUTCOME[outcomeOf(result)].tone}>{applied ? "Done" : OUTCOME[outcomeOf(result)].label}</Badge>
              {rulesOf(result).length > 0 && <strong>{rulesOf(result).join(", ")}</strong>}
              {result.actions.filter((action) => action.verdict !== "skip").map((action, index) => <Badge key={index} icon={actionIcon(action.type)}>{actionChip(action)}</Badge>)}
              <Button size="sm" variant="ghost" iconEnd="arrow-right" onClick={() => router.push(`/lab/runs/${run.id}`)}>Details</Button>
            </Row>
            <p className="ui-muted" style={{ margin: "var(--s-1) 0 0" }}>{result.error ?? result.reason}</p>
          </div>
        )}
      </div>
    </li>
  );
}
