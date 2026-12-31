"use client";

import type { DoNotContactEntry } from "@app/db";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Card, EmptyState, Field, FormActions, Grow, Input, Pagination, Row, SearchInput, Select, Stack, Table, Textarea, useConfirm, type Column } from "@/components/ui";
import { day, plural } from "./format";
import { useSave } from "./useSave";

const WHY: Record<string, string> = { user: "Added by you", import: "Added by you, as a list", bounce: "An email came back", unsubscribe: "They asked for it" };
type Added = { added: number; already: number; stopped: number; notUnderstood: string[] };

export function AddDoNotContact() {
  const { save, busy, problem } = useSave();
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [result, setResult] = useState<Added | null>(null);
  return (
    <Card title="Add to the list">
      <form onSubmit={async (event) => {
        event.preventDefault();
        const added = await save<Added>("/api/people/do-not-contact", { body: { entries: text.split(/[\s,;]+/).filter(Boolean), note: note || null } });
        setResult(added);
        if (added) { setText(added.notUnderstood.join("\n")); setNote(""); }
      }}>
        <Stack gap={4}>
          <Field label="Addresses or domains" hint="One per line, or separated by commas. A domain such as acme.com covers everybody there." error={problem?.message}><Textarea rows={3} value={text} onChange={(event) => setText(event.target.value)} /></Field>
          <Field label="Why" optional><Input value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} /></Field>
          {result && (
            <Alert tone={result.notUnderstood.length ? "warn" : "good"} title={`${plural(result.added, "entry", "entries")} added`}>
              {[result.already > 0 && `${result.already} already on the list.`, result.stopped > 0 && `${plural(result.stopped, "sequence")} stopped.`, result.notUnderstood.length > 0 && "What is left in the box is neither an address nor a domain."].filter(Boolean).join(" ")}
            </Alert>
          )}
          <FormActions><Button type="submit" variant="primary" loading={busy} disabled={!text.trim()}>Add</Button></FormActions>
        </Stack>
      </form>
    </Card>
  );
}

export function DoNotContactTable({ entries, total, page, q, source, tz }: { entries: DoNotContactEntry[]; total: number; page: number; q: string; source: string; tz: string }) {
  const router = useRouter();
  const confirm = useConfirm();
  const { save, busy } = useSave();
  const [query, setQuery] = useState(q);
  const go = (next: { q?: string; source?: string; page?: number }) => {
    const params = new URLSearchParams();
    const merged = { q: query, source, ...next };
    if (merged.q) params.set("q", merged.q);
    if (merged.source) params.set("source", merged.source);
    if (next.page && next.page > 1) params.set("page", String(next.page));
    router.push(`/people/do-not-contact${params.size ? `?${params}` : ""}`);
  };
  const columns: Column<DoNotContactEntry>[] = [
    { key: "value", header: "Who", cell: (row) => <div style={{ minWidth: 180, overflowWrap: "anywhere" }}><strong>{row.kind === "domain" ? `Everybody at ${row.value}` : row.value}</strong>{row.contactId && <div><Link href={`/people/${row.contactId}`}>{row.contactName ?? "See this person"}</Link></div>}</div> },
    { key: "source", header: "Why", cell: (row) => <><div>{WHY[row.source] ?? row.source}</div>{row.note && row.source !== "unsubscribe" && <div className="ui-muted">{row.note}</div>}{row.messageId && <Link href={`/rules/explain/${encodeURIComponent(row.messageId)}`}>The email</Link>}</> },
    { key: "createdAt", header: "Since", nowrap: true, cell: (row) => day(row.createdAt, tz) },
  ];
  const remove = async (row: DoNotContactEntry) => {
    const asked = row.source === "unsubscribe";
    if (await confirm({ title: `Take ${row.value} off the list?`, message: `${asked ? "They asked you not to write to them. Only do this if they have told you otherwise. " : ""}Sequences may write to them again. Nothing starts by itself.`, confirmLabel: "Take off", danger: asked })) await save(`/api/people/do-not-contact/${row.id}`, { method: "DELETE", done: "Taken off the list", toastErrors: true });
  };
  return (
    <Card flush title={plural(total, "entry", "entries")} footer={total > 50 ? <Pagination page={page} pageCount={Math.ceil(total / 50)} onPageChange={(next) => go({ page: next })} /> : undefined}>
      <div style={{ padding: "var(--s-3) var(--s-4)" }}>
        <Row gap={2}><Grow style={{ flexBasis: 200 }}><SearchInput aria-label="Search the list" value={query} onChange={setQuery} onSearch={(text) => go({ q: text })} /></Grow><Select aria-label="Why they are on it" style={{ width: "auto" }} value={source} onChange={(event) => go({ source: event.target.value })} options={[{ value: "", label: "Any reason" }, ...Object.entries(WHY).map(([value, label]) => ({ value, label }))]} /></Row>
      </div>
      <Table caption="Do not contact" columns={columns} rows={entries} rowKey={(row) => row.id} rowActions={(row) => <Button size="sm" loading={busy} onClick={() => remove(row)}>Take off</Button>} empty={<EmptyState compact icon="shield" title={q || source ? "Nothing matches" : "Nobody is on the list"} description={q || source ? undefined : "People who ask you to stop, and addresses that bounce, are added here by themselves."} />} />
    </Card>
  );
}
