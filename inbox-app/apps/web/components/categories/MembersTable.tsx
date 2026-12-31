"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Button, Card, Checkbox, DropdownMenu, EmptyState, Grow, LinkButton, Pagination, RelativeTime, Row, SearchInput, Table, type Column } from "@/components/ui";
import { useSenderActions } from "@/components/senders/useSenderActions";
import type { Choice } from "./CategoryPicker";
import { plural, setBy } from "./text";
import { useAssign } from "./useAssign";

export type Member = { id: string; email: string; name: string | null; total: number; recent: number; lastSeenAt: Date | string; source: string; ruleName: string | null; confidence: number | null };
const PAGE = 25;

/** The senders of one category, with actions for several at once. */
export function MembersTable({ members, others }: { members: Member[]; others: Choice[] }) {
  const { assign, release, busy } = useAssign();
  const senderActions = useSenderActions();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const shown = useMemo(() => {
    const text = query.trim().toLowerCase();
    return text ? members.filter((member) => member.email.includes(text) || member.name?.toLowerCase().includes(text)) : members;
  }, [members, query]);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const current = Math.min(page, pages);
  const rows = shown.slice((current - 1) * PAGE, current * PAGE);
  const chosen = members.filter((member) => picked.has(member.id));
  const pick = (ids: string[], on: boolean) => setPicked((now) => { const next = new Set(now); for (const id of ids) on ? next.add(id) : next.delete(id); return next; });
  const then = async (work: Promise<boolean>) => { if (await work) setPicked(new Set()); };

  const columns: Column<Member>[] = [
    {
      key: "select", width: 36,
      header: <Checkbox label={<span className="ui-sr-only">Select every sender on this page</span>} checked={rows.length > 0 && rows.every((row) => picked.has(row.id))} onChange={(event) => pick(rows.map((row) => row.id), event.target.checked)} />,
      cell: (row) => <Checkbox label={<span className="ui-sr-only">Select {row.email}</span>} checked={picked.has(row.id)} onChange={(event) => pick([row.id], event.target.checked)} />,
    },
    {
      key: "email", header: "Sender",
      cell: (row) => (
        <div style={{ minWidth: 180, overflowWrap: "anywhere" }}>
          <Link href={`/senders/${row.id}`}><strong>{row.name || row.email}</strong></Link>
          {row.name && <div className="ui-muted">{row.email}</div>}
        </div>
      ),
    },
    { key: "recent", header: "Last 30 days", align: "right" },
    { key: "total", header: "All emails", align: "right" },
    { key: "lastSeenAt", header: "Latest", nowrap: true, cell: (row) => <RelativeTime value={row.lastSeenAt} /> },
    { key: "source", header: "Chosen by", cell: (row) => setBy(row.source, row.ruleName, row.confidence) },
  ];

  return (
    <Card flush title="Senders" footer={<Pagination page={current} pageCount={pages} onPageChange={setPage} summary={plural(shown.length, "sender")} />}>
      <div style={{ padding: "var(--s-3) var(--s-4)" }}>
        <Row gap={2}>
          <Grow style={{ flexBasis: 200 }}><SearchInput aria-label="Search senders in this category" placeholder="Search by name or address" value={query} onChange={(text) => { setQuery(text); setPage(1); }} /></Grow>
          {chosen.length > 0 && (
            <>
              <span className="ui-muted">{chosen.length} selected</span>
              <DropdownMenu label="Move to" trigger={<Button size="sm" iconEnd="chevron-down" loading={busy}>Move to</Button>} items={others.map((category) => ({ label: category.name, onSelect: () => void then(assign(chosen, category)) }))} />
              <Button size="sm" loading={busy} onClick={() => then(assign(chosen, null))}>Take out</Button>
              <Button size="sm" loading={busy} onClick={() => then(release(chosen))}>Let rules and AI decide</Button>
              <Button size="sm" icon="archive" loading={senderActions.busy} onClick={() => then(senderActions.archive(chosen))}>Archive their emails</Button>
            </>
          )}
        </Row>
      </div>
      <Table
        caption="Senders in this category" columns={columns} rows={rows} rowKey={(row) => row.id}
        empty={query ? <EmptyState compact icon="search" title="No senders match" /> : <EmptyState compact icon="users" title="Nobody here yet" description="Select senders on the senders screen and choose this category." action={<LinkButton size="sm" href="/senders">Senders</LinkButton>} />}
      />
    </Card>
  );
}
