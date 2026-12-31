"use client";

import type { EnrollResult } from "@app/db";
import Link from "next/link";
import { useState } from "react";
import { Alert, Badge, Button, Card, Checkbox, EmptyState, FormActions, Grow, Row, SearchInput, Stack } from "@/components/ui";
import { plural } from "@/components/people/format";
import { useSave } from "@/components/people/useSave";

export type Candidate = { contactId: string; leadId: string | null; name: string; email: string; about: string; /** Could get an email without the user's say. */ sends: boolean; blocked: boolean };
const AT_ONCE = 200;

/** Choose who starts in a sequence. */
export function EnrollForm({ sequenceId, candidates, more, on }: { sequenceId: string; candidates: Candidate[]; /** Found, but not listed. */ more: number; on: boolean }) {
  const { save, busy, problem } = useSave();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<{ started: number; refused: EnrollResult["refused"] } | null>(null);
  const text = query.trim().toLowerCase();
  const shown = text ? candidates.filter((entry) => `${entry.name} ${entry.email} ${entry.about}`.toLowerCase().includes(text)) : candidates;
  const free = shown.filter((entry) => !entry.blocked);
  const all = free.length > 0 && free.every((entry) => picked.has(entry.contactId));
  const toggle = (ids: string[], yes: boolean) => setPicked((now) => { const next = new Set(now); for (const id of ids) yes ? next.add(id) : next.delete(id); return next; });
  const chosen = candidates.filter((entry) => picked.has(entry.contactId));
  const sending = chosen.filter((entry) => entry.sends).length;
  if (candidates.length === 0) return <EmptyState icon="users" title="Nobody to add" description="Everybody here is in a sequence already, or there is nobody yet." />;
  return (
    <Stack gap={4}>
      {result && (
        <Alert tone={result.refused.length ? "warn" : "good"} title={`${plural(result.started, "person", "people")} started${on ? "" : ". The sequence is paused, so nothing happens yet"}`}>
          {result.refused.length > 0 && <><div>{plural(result.refused.length, "person", "people")} could not start:</div><ul style={{ margin: "var(--s-2) 0 0", paddingLeft: "var(--s-5)" }}>{result.refused.slice(0, 20).map((entry) => <li key={entry.contactId}>{entry.name}: {entry.reason}</li>)}</ul></>}
        </Alert>
      )}
      <Card>
        <Stack gap={3}>
          <Row gap={3}><Grow style={{ flexBasis: 220 }}><SearchInput aria-label="Search" placeholder="Name, address or lead" value={query} onChange={setQuery} /></Grow><Checkbox label={`All ${free.length} shown`} checked={all} onChange={(event) => toggle(free.map((entry) => entry.contactId), event.target.checked)} /></Row>
          <Stack gap={3} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {shown.slice(0, 300).map((entry) => (
              <li key={entry.contactId}>
                <Row gap={2} align="start">
                  <Grow><Checkbox disabled={entry.blocked} checked={picked.has(entry.contactId)} onChange={(event) => toggle([entry.contactId], event.target.checked)} label={entry.name} hint={[entry.about, entry.email].filter(Boolean).join(" · ")} /></Grow>
                  {entry.blocked ? <Badge tone="warn">Do not contact</Badge> : entry.sends ? <Badge tone="accent">Sends by itself</Badge> : <Badge>Drafts</Badge>}
                  <Link href={`/people/${entry.contactId}`}>See</Link>
                </Row>
              </li>
            ))}
          </Stack>
          {more > 0 && <p className="ui-muted" style={{ margin: 0 }}>{plural(more, "more person", "more people")} not listed. Use a segment to narrow it down.</p>}
          <FormActions error={problem?.message ?? (picked.size > AT_ONCE ? `Add up to ${AT_ONCE} people at a time.` : null)}>
            <Button variant="primary" loading={busy} disabled={picked.size === 0 || picked.size > AT_ONCE} onClick={async () => {
              const done = await save<{ started: number; refused: EnrollResult["refused"] }>(`/api/sequences/${sequenceId}/people`, { body: { people: chosen.map(({ contactId, leadId }) => ({ contactId, leadId })) } });
              if (done) { setResult(done); setPicked(new Set()); window.scrollTo({ top: 0 }); }
            }}>{picked.size ? `Start ${plural(picked.size, "person", "people")}` : "Start"}</Button>
            {sending > 0 && <span className="ui-muted">{plural(sending, "of them gets", "of them get")} emails without you looking first.</span>}
          </FormActions>
        </Stack>
      </Card>
    </Stack>
  );
}
