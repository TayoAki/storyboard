"use client";

import type { AiDraft } from "@app/db";
import { useState } from "react";
import { Alert, Badge, Button, Card, Checkbox, CodeBlock, Collapsible, DateTime, EmptyState, Field, FormActions, Grow, NumberInput, RelativeTime, Row, Section, Spinner, Stack, Switch, useApi, useConfirm, useToast } from "@/components/ui";

type Settings = { enabled: boolean; days: number; lastScanAt: Date | string | null; scanning: boolean; scanError: string | null };
const SOURCE = { rule: "Reply written for a rule", follow_up: "Follow-up" } as const;
const plural = (n: number) => `${n} draft${n === 1 ? "" : "s"}`;

export function DraftCleanup({ settings, drafts, keepDays }: { settings: Settings; drafts: AiDraft[]; keepDays: number }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const [days, setDays] = useState(String(settings.days));
  const [daily, setDaily] = useState(settings.enabled);
  const [picked, setPicked] = useState<string[]>([]);
  const old = drafts.filter((draft) => draft.status === "old" || draft.status === "failed" || draft.status === "deleting");
  const edited = drafts.filter((draft) => draft.status === "edited");
  const deleted = drafts.filter((draft) => draft.status === "deleted");
  const choosable = old.filter((draft) => draft.status !== "deleting").map((draft) => draft.id);
  const chosen = picked.filter((id) => choosable.includes(id));
  const goodDays = /^\d+$/.test(days) && Number(days) >= 1 && Number(days) <= 365;

  async function scan() {
    const result = await api.run("/api/replies/drafts", { body: { action: "scan" } });
    if (!result.ok) toast.error("Could not look", result.error);
  }
  async function remove() {
    if (!(await confirm({ title: `Delete ${plural(chosen.length)}?`, message: `A draft you have changed since this list was made is skipped. Deleting cannot be undone in your mailbox, but the text is kept here for ${keepDays} days, so you can put it back as a new draft.`, confirmLabel: "Delete", danger: true }))) return;
    const result = await api.run<{ count: number }>("/api/replies/drafts", { body: { action: "delete", ids: chosen } });
    if (!result.ok) return void toast.error("Could not delete", result.error);
    setPicked([]);
    toast.success(`Deleting ${plural(result.data.count)}`);
  }

  const line = (draft: AiDraft) => (
    <Stack gap={1}>
      <strong>{draft.subject || "(no subject)"}</strong>
      <span className="ui-muted">To {draft.to} · {SOURCE[draft.source]}, written <RelativeTime value={draft.writtenAt} /></span>
      {draft.note && <span>{draft.note}.</span>}
    </Stack>
  );
  const rows = (items: AiDraft[], render: (draft: AiDraft) => React.ReactNode) => (
    <ul style={{ margin: 0, padding: 0 }}>
      {items.map((draft, index) => <li key={draft.id} style={{ listStyle: "none", padding: "var(--s-3) var(--s-4)", borderTop: index ? "1px solid var(--line)" : undefined }}>{render(draft)}</li>)}
    </ul>
  );

  return (
    <Stack gap={6}>
      <form onSubmit={async (event) => {
        event.preventDefault();
        if (!goodDays) return;
        const result = await api.run("/api/replies/drafts", { method: "PUT", body: { enabled: daily, days: Number(days) } });
        if (result.ok) toast.success("Saved");
      }}>
        <Card title="What counts as old">
          <Stack gap={4}>
            <Field label="Days since the app wrote the draft" error={goodDays ? undefined : "Enter a whole number from 1 to 365."}><NumberInput min={1} max={365} value={days} onChange={(event) => setDays(event.target.value)} style={{ maxWidth: 160 }} /></Field>
            <Switch label="Delete old drafts once a day without asking" hint={`Only drafts nobody has touched. Each one's text is kept here for ${keepDays} days.`} checked={daily} onChange={(event) => setDaily(event.target.checked)} />
            <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>Save</Button></FormActions>
          </Stack>
        </Card>
      </form>

      <Section
        title="Old and unchanged" description="Unsent drafts this app wrote, exactly as it left them."
        actions={<Row>{settings.scanning ? <Spinner size="sm" label="Looking in your mailbox" /> : <Button icon="search" disabled={api.busy} onClick={scan}>Look now</Button>}{chosen.length > 0 && <Button variant="danger" icon="trash" disabled={api.busy} onClick={remove}>Delete {chosen.length}</Button>}</Row>}
      >
        <Stack gap={3}>
          {settings.scanError && <Alert tone="bad" title="The mailbox could not be read">{settings.scanError}</Alert>}
          {settings.lastScanAt && <span className="ui-muted">Last looked <RelativeTime value={settings.lastScanAt} />.</span>}
          <Card flush>
            {old.length === 0 ? (
              <EmptyState compact icon="edit" title={settings.lastScanAt ? "No old drafts" : "Not looked yet"} description={settings.lastScanAt ? "Every draft this app wrote is recent, sent, deleted or changed by you." : "Press “Look now” to find them. Looking deletes nothing."} />
            ) : (
              <>
                {choosable.length > 1 && <div style={{ padding: "var(--s-3) var(--s-4)", borderBottom: "1px solid var(--line)" }}><Checkbox label={`Choose all ${choosable.length}`} checked={chosen.length === choosable.length} onChange={(event) => setPicked(event.target.checked ? choosable : [])} /></div>}
                {rows(old, (draft) => (
                  <Row align="start" gap={3} nowrap>
                    {draft.status === "deleting" ? <Spinner size="sm" label="Deleting" /> : (
                      <Checkbox label={<span className="ui-sr-only">Choose {draft.subject}</span>} checked={chosen.includes(draft.id)} onChange={(event) => setPicked(event.target.checked ? [...chosen, draft.id] : chosen.filter((id) => id !== draft.id))} />
                    )}
                    <Grow>{line(draft)}</Grow>
                    {draft.status === "failed" && <Badge tone="bad">Not deleted</Badge>}
                  </Row>
                ))}
              </>
            )}
          </Card>
        </Stack>
      </Section>

      {edited.length > 0 && <Section title="Changed since: left alone" description="These differ from what the app wrote, so they are yours. The app never deletes them."><Card flush>{rows(edited, line)}</Card></Section>}

      {deleted.length > 0 && (
        <Section title="Deleted" description={`The text is kept for ${keepDays} days after deleting, then removed for good.`}>
          <Card flush>
            {rows(deleted, (draft) => (
              <Stack gap={2}>
                <Row align="start" gap={3}>
                  <Grow style={{ flexBasis: 220 }}>
                    {line(draft)}
                    <span className="ui-muted">Deleted {draft.deletedBy === "schedule" ? "by the daily clean-up" : "by you"} <DateTime value={draft.deletedAt!} /> · text kept until <DateTime value={draft.keptUntil!} dateOnly /></span>
                  </Grow>
                  {draft.restore === "done" ? <Badge tone="good" icon="check">Put back</Badge> : draft.restore === "working" ? <Spinner size="sm" label="Putting it back" /> : (
                    <Button size="sm" icon="undo" disabled={api.busy} onClick={async () => {
                      const result = await api.run(`/api/replies/drafts/${draft.id}/restore`);
                      if (result.ok) toast.success("Putting it back", "It returns to your Drafts folder as a new draft.");
                      else toast.error("Could not put it back", result.error);
                    }}>Put back</Button>
                  )}
                </Row>
                {draft.restore === "failed" && <span>The last try to put it back failed.</span>}
                {draft.keptBody !== null && <Collapsible title="Show the text"><CodeBlock>{draft.keptBody}</CodeBlock></Collapsible>}
              </Stack>
            ))}
          </Card>
        </Section>
      )}
    </Stack>
  );
}
