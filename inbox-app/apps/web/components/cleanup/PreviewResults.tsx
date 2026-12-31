"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, apiRequest, Avatar, Badge, Button, Card, DateTime, EmptyState, Grid, ProgressBar, Row, Stack, VirtualList } from "@/components/ui";
import type { BreakdownView, MatchView, ScanView } from "./types";
import { conversations, count, LIMITS } from "./words";

const PAGE = 100;

/** The browsable list of what a preview found, loaded a page at a time. Optionally one sender's only. */
function MatchList({ scanId, sender, total }: { scanId: string; sender: string | null; total: number }) {
  const [rows, setRows] = useState<MatchView[]>([]);
  const [known, setKnown] = useState(total);
  const [failed, setFailed] = useState(false);
  const router = useRouter();
  const loading = useRef(false);
  const key = `${scanId}|${sender ?? ""}`;
  const current = useRef(key);

  const load = useCallback(async (offset: number) => {
    if (loading.current) return;
    loading.current = true;
    const result = await apiRequest<{ matches: MatchView[]; total: number }>(`/api/cleanup/scans/${scanId}/matches?offset=${offset}&limit=${PAGE}${sender ? `&sender=${encodeURIComponent(sender)}` : ""}`, { method: "GET" });
    loading.current = false;
    if (current.current !== key) return;
    if (!result.ok) return setFailed(true);
    setFailed(false);
    setKnown(result.data.total);
    setRows((before) => (offset === 0 ? result.data.matches : [...before, ...result.data.matches]));
  }, [scanId, sender, key]);

  useEffect(() => {
    current.current = key;
    loading.current = false;
    setRows([]);
    void load(0);
  }, [key, load]);

  return (
    <Stack gap={2}>
      <div style={{ height: 364, border: "1px solid var(--border)", borderRadius: "var(--radius)", overflow: "hidden" }}>
        <VirtualList
          label="Conversations this cleanup would change"
          rows={rows}
          rowKey={(row) => row.threadId}
          rowHeight={60}
          onActivate={(row) => router.push(`/mail/thread/${encodeURIComponent(row.threadId)}`)}
          onEndReached={() => rows.length < known && void load(rows.length)}
          empty={<EmptyState compact title={failed ? "The list could not be loaded" : "Loading…"} />}
          renderRow={(row) => (
            <>
              <Avatar name={row.senderName ?? row.sender} size={28} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {row.unread ? <strong>{row.subject || "(no subject)"}</strong> : row.subject || "(no subject)"}
                </div>
                <div className="ui-muted" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {row.senderName ?? row.sender}
                  {row.messageCount > 1 ? ` · ${row.messageCount} messages` : ""} · {row.snippet}
                </div>
              </div>
              <span className="ui-muted" style={{ flex: "0 0 auto", whiteSpace: "nowrap" }}>
                <DateTime value={row.lastActivityAt} dateOnly />
              </span>
            </>
          )}
        />
      </div>
      <div className="ui-muted">
        Showing {count(rows.length)} of {count(known)}, oldest first: the order a run works in. Scroll for more.
      </div>
    </Stack>
  );
}

/** What a finished preview found: the count, the breakdown by age and sender, and the conversations themselves. */
export function PreviewResults({ scan, breakdown }: { scan: ScanView; breakdown: BreakdownView | null }) {
  const [sender, setSender] = useState<string | null>(null);
  useEffect(() => setSender(null), [scan.id]);

  const unreadable = scan.unreadable > 0 && (
    <Alert tone="warn" title={`${conversations(scan.unreadable)} could not be opened`}>
      The mailbox did not answer for {scan.unreadable === 1 ? "it" : "them"}, so {scan.unreadable === 1 ? "it is" : "they are"} not in this preview and a run leaves {scan.unreadable === 1 ? "it" : "them"} alone.
    </Alert>
  );
  if (scan.matched === 0) {
    return (
      <Stack gap={3}>
        <EmptyState icon="check-circle" title="Nothing matches" description={`${count(scan.scanned)} conversations were looked at and none falls under these criteria. Nothing would change.`} />
        {scan.truncated && <Alert tone="warn" title="Not everything was looked at">{LIMITS.scan}</Alert>}
        {unreadable}
      </Stack>
    );
  }
  const senderTotal = sender ? (breakdown?.bySender.find((row) => row.sender === sender)?.count ?? 0) : scan.matched;

  return (
    <Stack gap={4}>
      <div>
        <div style={{ fontSize: "var(--text-xl, 1.5rem)", fontWeight: 600 }}>{conversations(scan.matched)} match</div>
        <div className="ui-muted">
          Out of {count(scan.scanned)} looked at.
          {breakdown && ` From ${count(breakdown.senderCount)} sender${breakdown.senderCount === 1 ? "" : "s"}.`}
          {breakdown?.oldest && (
            <>
              {" "}The oldest is from <DateTime value={breakdown.oldest} dateOnly />, the newest from <DateTime value={breakdown.newest!} dateOnly />.
            </>
          )}
        </div>
      </div>
      {scan.truncated ? (
        <Alert tone="warn" title="This preview stopped at its limit">
          {LIMITS.scan} There may be more old mail that matches. Run this cleanup, then preview again to reach it.
        </Alert>
      ) : (
        <div className="ui-muted">The whole {scan.criteria.scope === "inbox" ? "inbox" : "mailbox"} was looked at.</div>
      )}

      {unreadable}
      {breakdown && (
        <Grid min={300} gap={4}>
          <Card title="By age" fill>
            <Stack gap={4}>
              {breakdown.byAge.map((bucket) => (
                <ProgressBar key={bucket.label} label={`${bucket.label}: ${count(bucket.count)}`} value={bucket.count} max={scan.matched} />
              ))}
            </Stack>
          </Card>
          <Card title="By sender" description="Press a sender to see only its conversations below." fill>
            <Stack gap={1}>
              {breakdown.bySender.map((row) => (
                <Button key={row.sender} variant="ghost" block aria-pressed={sender === row.sender} onClick={() => setSender(sender === row.sender ? null : row.sender)}>
                  <Row gap={2} nowrap style={{ width: "100%" }}>
                    <span style={{ flex: 1, minWidth: 0, textAlign: "left", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.name ? `${row.name} (${row.sender})` : row.sender}</span>
                    <Badge tone={sender === row.sender ? "accent" : "neutral"}>{count(row.count)}</Badge>
                  </Row>
                </Button>
              ))}
              {breakdown.otherSenders > 0 && (
                <div className="ui-muted" style={{ padding: "var(--s-2)" }}>
                  …and {count(breakdown.otherSenders)} more from {count(breakdown.senderCount - breakdown.bySender.length)} other senders.
                </div>
              )}
            </Stack>
          </Card>
        </Grid>
      )}

      <Card
        title={sender ? `Conversations from ${sender}` : "Conversations that match"}
        description="Press one to read it. Your browser’s Back button returns to this preview."
        actions={sender ? <Button size="sm" icon="close" onClick={() => setSender(null)}>Show all</Button> : undefined}
      >
        <MatchList scanId={scan.id} sender={sender} total={senderTotal} />
      </Card>
    </Stack>
  );
}
