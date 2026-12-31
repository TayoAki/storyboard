"use client";

import { useState } from "react";
import { Alert, Badge, Button, Card, DateTime, Dialog, Field, Row, Select, Stack, Switch, useToast } from "@/components/ui";
import { useSensitive } from "./useSensitive";

export type RetentionRow = { id: string; title: string; what: string; keeps: string; enabled: boolean; days: number; stored: number; oldest: string | null; busy: boolean };
type Preview = { days: number; cutoff: string; count: number; kept: number; oldest: string | null; newest: string | null };

const CHOICES = [30, 60, 90, 180, 365, 730, 1825, 3650];
const words = (days: number) => (days < 365 ? `${days} days` : days % 365 === 0 ? `${days / 365} ${days === 365 ? "year" : "years"}` : `${days} days`);
const records = (n: number) => `${n.toLocaleString("en")} ${n === 1 ? "record" : "records"}`;

/** One kind of record: how long it is kept, what would go, and removing it now. */
export function RetentionCard({ row, mayChange }: { row: RetentionRow; mayChange: boolean }) {
  const sensitive = useSensitive();
  const toast = useToast();
  const [days, setDays] = useState(row.days);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [asking, setAsking] = useState<"on" | "now" | null>(null);

  async function look(next: "on" | "now") {
    const result = await sensitive.run<{ preview: Preview }>("/api/security/retention/preview", { body: { kind: row.id, days }, refresh: false });
    if (!result.ok) return toast.error("Could not count the records", result.error);
    setPreview(result.data.preview);
    setAsking(next);
  }
  async function save(enabled: boolean, length = days) {
    const result = await sensitive.run("/api/security/retention", { method: "PUT", body: { kind: row.id, enabled, days: length } });
    if (result.ok) toast.success(enabled ? `Kept for ${words(length)}` : "Kept until you delete it", enabled ? "Older records go within the hour, then once a day." : undefined);
    else if (!result.cancelled) toast.error("Nothing was changed", result.error);
    if (!result.ok) setDays(row.days);
    setAsking(null);
  }
  async function removeNow() {
    if (!preview) return;
    const result = await sensitive.run("/api/security/retention/run", { body: { kind: row.id, days, count: preview.count, cutoff: preview.cutoff } });
    if (result.ok) {
      toast.success("Removing them now", "The result appears under Past removals.");
      setAsking(null);
    } else if (result.body?.preview) {
      setPreview(result.body.preview);
      toast.error("Look again", result.error);
    } else if (!result.cancelled) toast.error("Nothing was removed", result.error);
  }

  return (
    <Card title={row.title} description={row.what} actions={row.busy ? <Badge tone="info" icon="clock">Removing old ones</Badge> : row.enabled ? <Badge tone="good" icon="check">On</Badge> : <Badge>Off</Badge>}>
      <Stack gap={4}>
        <p style={{ margin: 0 }} className="ui-muted">{row.keeps}</p>
        <p style={{ margin: 0 }}>{row.stored ? <>{records(row.stored)}{row.oldest && <>, the oldest from <DateTime value={row.oldest} dateOnly /></>}.</> : "Nothing stored."}</p>
        {mayChange && (
          <Row align="end" gap={4}>
            <Field label="Keep for"><Select value={String(days)} disabled={sensitive.busy} onChange={(event) => { const next = Number(event.target.value); setDays(next); }} options={[...new Set([...CHOICES, row.days])].sort((a, b) => a - b).map((value) => ({ value: String(value), label: words(value) }))} /></Field>
            {row.enabled && days !== row.days && <Button variant="primary" loading={sensitive.busy} onClick={() => look("on")}>Save</Button>}
            <Button loading={sensitive.busy} disabled={row.busy} onClick={() => look("now")}>See what would go</Button>
            <Switch label="Remove older ones automatically" checked={row.enabled} disabled={sensitive.busy} onChange={(event) => (event.target.checked ? look("on") : save(false))} />
          </Row>
        )}
      </Stack>
      <Dialog open={asking !== null} onClose={() => { setAsking(null); setDays(row.enabled ? row.days : days); }} title={asking === "on" ? `Keep ${row.title.toLowerCase()} for ${words(days)}?` : `${row.title}: older than ${words(days)}`}
        footer={<>
          <Button onClick={() => { setAsking(null); if (row.enabled) setDays(row.days); }}>{asking === "on" ? "Cancel" : "Close"}</Button>
          {asking === "on" ? <Button variant="danger" loading={sensitive.busy} onClick={() => save(true)}>Turn it on</Button>
            : <Button variant="danger" disabled={!preview?.count} loading={sensitive.busy} onClick={removeNow}>{preview?.count ? `Remove ${records(preview.count)} now` : "Remove now"}</Button>}
        </>}>
        {preview && (
          <Stack gap={3}>
            <p style={{ margin: 0 }}><strong>{preview.count ? `${records(preview.count)} would go` : "Nothing would go today"}</strong>{preview.count > 0 && preview.oldest && preview.newest && <>, from <DateTime value={preview.oldest} dateOnly /> to <DateTime value={preview.newest} dateOnly /></>}.</p>
            {preview.kept > 0 && <p style={{ margin: 0 }}>{records(preview.kept)} of that age {preview.kept === 1 ? "stays" : "stay"}: not finished yet, or changed in the last 30 days and still open to Undo.</p>}
            <Alert tone="warn">Removed records cannot be brought back. Your mailbox is not touched.</Alert>
          </Stack>
        )}
      </Dialog>
      {sensitive.dialog}
    </Card>
  );
}
