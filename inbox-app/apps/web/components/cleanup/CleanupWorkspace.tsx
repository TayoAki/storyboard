"use client";

import { CLEANUP_SCAN_CAP, parseCleanupCriteria, type CleanupAction, type CleanupCriteria } from "@app/core";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, apiRequest, Button, Card, Dialog, Field, Input, LinkButton, ProgressBar, Row, Section, Stack, useApi, useDisclosure, useToast } from "@/components/ui";
import { actionComplete } from "./ActionPicker";
import { CriteriaBuilder } from "./CriteriaBuilder";
import { PreviewResults } from "./PreviewResults";
import { RunStarter } from "./RunStarter";
import type { BreakdownView, ScanView, Starter } from "./types";
import { count } from "./words";

/** Text of a value with object keys in a fixed order: the database returns saved criteria with their keys reordered. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, inner) => (inner && typeof inner === "object" && !Array.isArray(inner) ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1))) : inner));
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const scanning = (scan: ScanView | null) => scan?.status === "queued" || scan?.status === "scanning";

type Props = {
  starters: Starter[];
  labels: string[];
  initialCriteria: CleanupCriteria;
  initialAction: CleanupAction;
  /** The saved cleanup the criteria come from. */
  initialPresetId: string | null;
  initialScan: ScanView | null;
  initialBreakdown: BreakdownView | null;
  /** A run that has not finished: no second one can start. */
  busyRunId: string | null;
};

/** Build criteria, preview them, then run: the three steps of a cleanup, on one screen. */
export function CleanupWorkspace({ starters, labels, initialCriteria, initialAction, initialPresetId, initialScan, initialBreakdown, busyRunId }: Props) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const saveDialog = useDisclosure();
  const [criteria, setCriteria] = useState(initialCriteria);
  const [action, setAction] = useState(initialAction);
  /** The saved cleanup these criteria came from, while they are unchanged. */
  const [presetId, setPresetId] = useState(initialPresetId);
  const [scan, setScan] = useState(initialScan);
  const [breakdown, setBreakdown] = useState(initialBreakdown);
  const [name, setName] = useState("");
  const [stopping, setStopping] = useState<string | null>(null);

  const checked = useMemo(() => parseCleanupCriteria(criteria), [criteria]);
  const stale = scan !== null && (!checked.ok || !same(checked.value, scan.criteria));

  // Opened with a preview, from a saved cleanup or by the assistant: that is what the person came to see.
  const results = useRef<HTMLDivElement>(null);
  const arrived = useRef(Boolean(initialScan));
  useEffect(() => {
    if (arrived.current) results.current?.scrollIntoView({ block: "start" });
    arrived.current = false;
  }, []);

  // Follow a running preview.
  const scanId = scan?.id;
  const active = scanning(scan);
  useEffect(() => {
    if (!scanId || !active) return;
    let stopped = false;
    const tick = async () => {
      const result = await apiRequest<{ scan: ScanView; breakdown: BreakdownView | null }>(`/api/cleanup/scans/${scanId}`, { method: "GET" });
      if (stopped || !result.ok) return;
      setScan(result.data.scan);
      setBreakdown(result.data.breakdown);
    };
    const timer = setInterval(tick, 1000);
    void tick();
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [scanId, active]);

  function edit(next: CleanupCriteria) {
    setCriteria(next);
    setPresetId(null);
  }
  function startFrom(starter: Starter) {
    setCriteria(starter.criteria);
    setAction(starter.action);
    setPresetId(starter.saved ? starter.id : null);
    setName(starter.saved ? starter.name : "");
  }

  async function preview() {
    if (!checked.ok) return toast.error("These criteria are not complete", checked.error);
    const result = await api.run<{ scanId: string }>("/api/cleanup/scans", { body: { criteria: checked.value, presetId, ...(actionComplete(action) ? { action } : {}) }, refresh: false });
    if (!result.ok) return toast.error("The preview did not start", result.error);
    setBreakdown(null);
    setScan({ id: result.data.scanId, presetId, criteria: checked.value, action, status: "queued", scanCap: CLEANUP_SCAN_CAP, scanned: 0, matched: 0, unreadable: 0, truncated: false, error: null, createdAt: new Date().toISOString(), finishedAt: null, runId: null, runnable: false });
    router.replace(`/cleanup/new?scan=${result.data.scanId}`, { scroll: false });
  }

  async function stop() {
    if (!scan) return;
    setStopping(scan.id);
    const result = await apiRequest(`/api/cleanup/scans/${scan.id}/cancel`);
    if (!result.ok) {
      setStopping(null);
      toast.error("The preview could not be stopped", result.error);
    }
  }

  async function save() {
    if (!checked.ok) return toast.error("These criteria are not complete", checked.error);
    const fresh = scan && !stale && scan.status === "done" ? scan.id : undefined;
    const result = await api.run<{ presetId: string }>("/api/cleanup/presets", { body: { name, criteria: checked.value, action, baselineScanId: fresh } });
    if (!result.ok) return;
    setPresetId(result.data.presetId);
    saveDialog.onClose();
    toast.success("Saved", "Find it on the Saved page, where you can also put it on a schedule.");
  }

  const blocked = busyRunId ? "Another cleanup is still in progress. Let it finish, or cancel it, before starting this one." : stale ? "The criteria changed after this preview. Preview again before running." : !scan?.runnable ? (scan?.runId ? "This preview was already used. Preview again to run once more." : "This preview is too old to run. Preview again.") : null;

  return (
    <Stack gap={6}>
      <Section title="1. Choose what to clean up" description="Start from a suggestion or one of your saved cleanups, then adjust.">
        <Stack gap={4}>
          <Row gap={2}>
            {starters.map((starter) => (
              <Button key={starter.id} size="sm" icon={same(starter.criteria, criteria) ? "check" : starter.saved ? "star" : undefined} title={starter.description} aria-pressed={same(starter.criteria, criteria)} onClick={() => startFrom(starter)}>
                {starter.name}
              </Button>
            ))}
          </Row>
          <CriteriaBuilder value={criteria} onChange={edit} labels={labels} />
          {!checked.ok && <Alert tone="warn">{checked.error}</Alert>}
          <Row gap={2}>
            <Button variant={scan && !stale ? "secondary" : "primary"} icon="eye" loading={api.busy && !saveDialog.open} disabled={!checked.ok || active} onClick={preview}>
              {scan && !stale ? "Preview again" : "Preview"}
            </Button>
            <Button icon="star" disabled={!checked.ok || !actionComplete(action)} onClick={() => { api.clearError(); saveDialog.onOpen(); }}>Save this cleanup…</Button>
            <span className="ui-muted">A preview only reads. Nothing changes until you confirm a run.</span>
          </Row>
        </Stack>
      </Section>

      {scan && (
        <div ref={results} style={{ scrollMarginTop: 64 }}>
        <Section title="2. Preview" description="What this cleanup would change, as of the moment it was previewed.">
          <Stack gap={4}>
            {active && (
              <Card>
                <Stack gap={3}>
                  <ProgressBar label={`Looked at ${count(scan.scanned)} conversations · ${count(scan.matched)} match so far`} />
                  <Row>
                    <Button size="sm" icon="close" loading={stopping === scan.id} onClick={stop}>Stop</Button>
                    <span className="ui-muted">{scan.status === "queued" ? "Waiting for the worker to pick it up." : `Reading the mailbox. Stops by itself at ${count(scan.scanCap)} conversations.`}</span>
                  </Row>
                </Stack>
              </Card>
            )}
            {scan.status === "cancelled" && <Alert tone="info" title="Preview stopped">It was stopped after {count(scan.scanned)} conversations, so it cannot be run. Preview again to see everything.</Alert>}
            {scan.status === "failed" && <Alert tone="bad" title="The preview failed">{scan.error ?? "The mailbox could not be read."} Nothing was changed.</Alert>}
            {scan.status === "done" && stale && <Alert tone="warn" title="This preview is for different criteria">You changed the criteria after it was made. Preview again to see what the new ones cover.</Alert>}
            {scan.status === "done" && <PreviewResults scan={scan} breakdown={breakdown} />}
          </Stack>
        </Section>
        </div>
      )}

      {scan?.status === "done" && scan.matched > 0 && (
        <Section title="3. Run" description="Changes only the conversations in the preview above.">
          <Card>
            <RunStarter scan={scan} breakdown={breakdown} action={action} onActionChange={setAction} labels={labels} blocked={blocked} />
            {busyRunId && (
              <Row style={{ marginTop: "var(--s-3)" }}>
                <LinkButton href={`/cleanup/${busyRunId}`} iconEnd="arrow-right">See the cleanup in progress</LinkButton>
              </Row>
            )}
          </Card>
        </Section>
      )}

      <Dialog
        open={saveDialog.open}
        onClose={saveDialog.onClose}
        title="Save this cleanup"
        description="Keeps the criteria and the chosen action under a name, to run again or put on a schedule."
        footer={
          <>
            <Button onClick={saveDialog.onClose}>Cancel</Button>
            <Button variant="primary" loading={api.busy} disabled={!name.trim()} onClick={save}>Save</Button>
          </>
        }
      >
        <Field label="Name" error={api.error ?? undefined}>
          <Input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} data-autofocus placeholder="Old newsletters" />
        </Field>
      </Dialog>
    </Stack>
  );
}
