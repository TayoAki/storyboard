"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Avatar, Badge, Button, Card, Checkbox, DropdownMenu, EmptyState, FilterBar, IconButton, Pagination, RelativeTime, Row, SearchInput, Select, Switch, Table,
  type Column, type MenuItem, type SortState,
} from "@/components/ui";
import { applyFilters, groupByDomain, isFiltered, NO_FILTERS, sortSenders, type DomainRow, type Filters } from "./filters";
import type { Choice } from "@/components/categories/CategoryPicker";
import { CategoryTag } from "@/components/categories/CategoryTag";
import { SenderBadges } from "./SenderBadges";
import { displayName, type SenderRow } from "./types";
import type { SenderActions } from "./useSenderActions";

const PAGE_SIZE = 25;
const hidden = (text: string) => <span className="ui-sr-only">{text}</span>;

type Props = {
  senders: SenderRow[];
  categories: Choice[];
  selected: Set<string>;
  onSelect: (ids: string[], on: boolean) => void;
  onOpen: (sender: SenderRow) => void;
  onUnsubscribe: (senders: SenderRow[]) => void;
  actions: SenderActions;
};

/** The searchable, sortable list of senders, or of their domains. */
export function SendersTable({ senders, categories, selected, onSelect, onOpen, onUnsubscribe, actions }: Props) {
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [sort, setSort] = useState<SortState>({ key: "recent", direction: "desc" });
  const [byDomain, setByDomain] = useState(false);
  const [page, setPage] = useState(1);
  const set = (patch: Partial<Filters>) => {
    setFilters((current) => ({ ...current, ...patch }));
    setPage(1);
  };

  const shown = useMemo(() => sortSenders(applyFilters(senders, filters), sort), [senders, filters, sort]);
  const domains = useMemo(() => (byDomain ? groupByDomain(shown) : []), [byDomain, shown]);
  const count = byDomain ? domains.length : shown.length;
  const pageCount = Math.max(1, Math.ceil(count / PAGE_SIZE));
  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);
  const slice = <T,>(rows: T[]) => rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const pageRows = slice(shown);
  const allOnPage = pageRows.length > 0 && pageRows.every((sender) => selected.has(sender.id));

  const menu = (sender: SenderRow): MenuItem[] => [
    { label: "Quick look", icon: "eye", onSelect: () => onOpen(sender) },
    { label: "Open their page", icon: "arrow-right", href: `/senders/${sender.id}` },
    { type: "separator" },
    sender.status === "kept" ? { label: "Undo keep", icon: "undo", onSelect: () => void actions.act([sender], "reset") } : { label: "Keep", icon: "check", onSelect: () => void actions.act([sender], "keep") },
    { label: "Unsubscribe", icon: "external", onSelect: () => onUnsubscribe([sender]) },
    sender.blocked ? { label: "See them again", icon: "inbox", onSelect: () => void actions.act([sender], "unblock") } : { label: "Stop seeing them", icon: "archive", onSelect: () => void actions.act([sender], "block") },
    { label: "Archive their emails", icon: "archive", onSelect: () => void actions.archive([sender]) },
  ];

  const columns: Column<SenderRow>[] = [
    {
      key: "select",
      width: 36,
      header: <Checkbox label={hidden("Select every sender on this page")} checked={allOnPage} onChange={(event) => onSelect(pageRows.map((s) => s.id), event.target.checked)} />,
      cell: (sender) => (
        <span onClick={(event) => event.stopPropagation()}>
          <Checkbox label={hidden(`Select ${sender.email}`)} checked={selected.has(sender.id)} onChange={(event) => onSelect([sender.id], event.target.checked)} />
        </span>
      ),
    },
    {
      key: "sender",
      header: "Sender",
      sortable: true,
      cell: (sender) => (
        <Row gap={2} nowrap>
          <Avatar name={displayName(sender)} size={28} />
          <div style={{ minWidth: 180 }}>
            <strong style={{ overflowWrap: "anywhere" }}>{displayName(sender)}</strong>
            {sender.name && <div className="ui-muted" style={{ overflowWrap: "anywhere" }}>{sender.email}</div>}
          </div>
        </Row>
      ),
    },
    { key: "category", header: "Category", sortable: true, nowrap: true, cell: (sender) => (sender.category?.name ? <CategoryTag name={sender.category.name} color={sender.category.color} /> : <span className="ui-muted">None</span>) },
    { key: "recent", header: "Last 30 days", sortable: true, align: "right" },
    { key: "total", header: "All emails", sortable: true, align: "right" },
    { key: "archived", header: "Archived", sortable: true, align: "right", cell: (sender) => (sender.total ? `${sender.archived} of ${sender.total}` : "0") },
    { key: "lastSeenAt", header: "Latest", sortable: true, nowrap: true, cell: (sender) => <RelativeTime value={sender.lastSeenAt} /> },
    { key: "status", header: "Status", sortable: true, nowrap: true, cell: (sender) => <SenderBadges sender={sender} /> },
    { key: "link", header: "Unsubscribe link", sortable: true, nowrap: true, cell: (sender) => (sender.unsubscribeHost ? sender.unsubscribeHost : <span className="ui-muted">None found</span>) },
  ];

  const domainColumns: Column<DomainRow>[] = [
    { key: "domain", header: "Domain", cell: (row) => <strong style={{ overflowWrap: "anywhere" }}>{row.domain}</strong> },
    { key: "senders", header: "Senders", align: "right", cell: (row) => row.senders.length },
    { key: "recent", header: "Last 30 days", align: "right" },
    { key: "total", header: "All emails", align: "right" },
    { key: "archived", header: "Archived", align: "right", cell: (row) => `${row.archived} of ${row.total}` },
    { key: "lastSeenAt", header: "Latest", nowrap: true, cell: (row) => <RelativeTime value={row.lastSeenAt} /> },
    { key: "picked", header: "Selected", align: "right", cell: (row) => `${row.senders.filter((s) => selected.has(s.id)).length} of ${row.senders.length}` },
  ];

  const empty = isFiltered(filters) ? (
    <EmptyState compact icon="search" title="No senders match" description="Try fewer filters." action={<Button size="sm" onClick={() => set(NO_FILTERS)}>Clear filters</Button>} />
  ) : (
    <EmptyState compact icon="users" title="No senders yet" description="Senders appear here as soon as the app handles an email from them." />
  );

  return (
    <Card
      flush
      footer={<Pagination page={page} pageCount={pageCount} onPageChange={setPage} summary={byDomain ? `${count} domain${count === 1 ? "" : "s"}, ${shown.length} senders` : `${count} of ${senders.length} sender${senders.length === 1 ? "" : "s"}`} />}
    >
      <div style={{ padding: "var(--s-3) var(--s-4)" }}>
        <FilterBar label="Filter senders">
          <SearchInput aria-label="Search senders" placeholder="Search by name, address or domain" value={filters.query} onChange={(query) => set({ query })} />
          <Select
            aria-label="Status"
            placeholder="Any status"
            value={filters.status}
            onChange={(event) => set({ status: event.target.value })}
            options={[
              { value: "suggested", label: "Worth a look" },
              { value: "undecided", label: "Undecided" },
              { value: "kept", label: "Kept" },
              { value: "unsubscribed", label: "Unsubscribed" },
              { value: "blocked", label: "Not shown" },
            ]}
          />
          <Select
            aria-label="Category"
            placeholder="Any category"
            value={filters.category}
            onChange={(event) => set({ category: event.target.value })}
            options={[...categories.map((category) => ({ value: category.id, label: category.name })), { value: "-", label: "No category" }]}
          />
          <Select
            aria-label="Volume"
            placeholder="Any volume"
            value={filters.volume}
            onChange={(event) => set({ volume: event.target.value })}
            options={[
              { value: "3", label: "3 or more in 30 days" },
              { value: "10", label: "10 or more in 30 days" },
              { value: "30", label: "30 or more in 30 days" },
            ]}
          />
          <Select
            aria-label="Latest email"
            placeholder="Any time"
            value={filters.recency}
            onChange={(event) => set({ recency: event.target.value })}
            options={[
              { value: "7", label: "Wrote in the last 7 days" },
              { value: "30", label: "Wrote in the last 30 days" },
              { value: "quiet", label: "Quiet for 30 days" },
            ]}
          />
          <Checkbox label="Has unsubscribe link" checked={filters.hasLink} onChange={(event) => set({ hasLink: event.target.checked })} />
          <Switch
            label="Group by domain"
            checked={byDomain}
            onChange={(event) => {
              setByDomain(event.target.checked);
              setPage(1);
            }}
          />
          {isFiltered(filters) && (
            <Button variant="ghost" size="sm" onClick={() => set(NO_FILTERS)}>
              Clear
            </Button>
          )}
        </FilterBar>
      </div>
      {byDomain ? (
        <Table
          caption="Senders grouped by domain"
          columns={domainColumns}
          rows={slice(domains)}
          rowKey={(row) => row.domain}
          empty={empty}
          onRowClick={(row) => {
            setByDomain(false);
            set({ query: `@${row.domain}` });
          }}
          rowActions={(row) => {
            const all = row.senders.every((s) => selected.has(s.id));
            return (
              <>
                <Button size="sm" onClick={() => onSelect(row.senders.map((s) => s.id), !all)}>
                  {all ? "Deselect" : row.senders.length === 1 ? "Select" : `Select all ${row.senders.length}`}
                </Button>
                {row.withLink > 0 && <Badge>{row.withLink} with a link</Badge>}
              </>
            );
          }}
        />
      ) : (
        <Table
          caption="Senders"
          columns={columns}
          rows={pageRows}
          rowKey={(sender) => sender.id}
          sort={sort}
          onSortChange={setSort}
          onRowClick={onOpen}
          empty={empty}
          rowActions={(sender) => <DropdownMenu label={`Actions for ${sender.email}`} trigger={<IconButton icon="more" label={`Actions for ${sender.email}`} size="sm" />} items={menu(sender)} />}
        />
      )}
    </Card>
  );
}
