"use client";

import type { PeopleFilter } from "@app/core";
import type { PeopleSort, Person } from "@app/db";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Badge, Button, Card, Checkbox, DownloadButton, DropdownMenu, EmptyState, Grow, Pagination, Row, SearchInput, Select, Stack, Table, useConfirm, type Column } from "@/components/ui";
import { OwesBadge, TagList } from "./bits";
import { paramsFromFilter } from "./filter";
import { day, personName, plural } from "./format";
import { PeopleFilters, type FilterChoices } from "./PeopleFilters";
import { useSave } from "./useSave";

const PAGE = 50;
const SORTS = [{ value: "last", label: "Latest contact first" }, { value: "name", label: "By name" }, { value: "company", label: "By company" }, { value: "emails", label: "Most emails first" }, { value: "added", label: "Newest first" }];

/**
 * People, filtered on the server; the filter lives in the address. With
 * `fixed` (a segment, a company) the filter cannot be changed here.
 */
export function PeopleTable({ people, total, page, filter, sort, choices, tz, fixed, exportHref, empty, title }: {
  people: Person[]; total: number; page: number; filter: PeopleFilter; sort: PeopleSort; choices: FilterChoices; tz: string; fixed?: { base: string }; exportHref: string; empty?: ReactNode; title?: string;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const { save, busy } = useSave();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState(filter.q ?? "");
  const [open, setOpen] = useState(false);
  const base = fixed?.base ?? "/people";
  const extra = Object.keys(filter).filter((key) => key !== "q").length;
  const go = (next: PeopleFilter, more: { sort?: string; page?: number } = {}) => {
    setPicked(new Set());
    const order = more.sort ?? sort;
    router.push(`${base}${paramsFromFilter(fixed ? {} : next, { sort: order === "last" ? undefined : order, page: more.page && more.page > 1 ? String(more.page) : undefined })}`);
  };
  const pick = (ids: string[], on: boolean) => setPicked((now) => { const next = new Set(now); for (const id of ids) on ? next.add(id) : next.delete(id); return next; });
  const ids = [...picked];
  const bulk = async (body: object, done: string) => { if (await save("/api/people/bulk", { body: { ids, ...body }, done, toastErrors: true })) setPicked(new Set()); };
  const remove = async () => {
    if (await confirm({ title: `Delete ${plural(ids.length, "person", "people")}?`, message: "Their notes and leads go too, and they leave every sequence. Your emails are not touched, and new mail does not bring them back.", confirmLabel: "Delete", danger: true })) await bulk({ do: "delete" }, "Deleted");
  };

  const columns: Column<Person>[] = [
    {
      key: "select", width: 36, header: <Checkbox label={<span className="ui-sr-only">Select everybody on this page</span>} checked={people.length > 0 && people.every((row) => picked.has(row.id))} onChange={(event) => pick(people.map((row) => row.id), event.target.checked)} />,
      cell: (row) => <Checkbox label={<span className="ui-sr-only">Select {personName(row)}</span>} checked={picked.has(row.id)} onChange={(event) => pick([row.id], event.target.checked)} />,
    },
    {
      key: "name", header: "Person", cell: (row) => (
        <div style={{ minWidth: 190, overflowWrap: "anywhere" }}>
          <Link href={`/people/${row.id}`}><strong>{personName(row)}</strong></Link>
          <div className="ui-muted">{row.name ? row.email : row.jobTitle}{row.name && row.jobTitle ? ` · ${row.jobTitle}` : ""}</div>
        </div>
      ),
    },
    ...(filter.companyId && fixed ? [] : [{ key: "company", header: "Company", cell: (row: Person) => (row.companyId ? <Link href={`/people/companies/${row.companyId}`}>{row.companyName}</Link> : <span className="ui-muted">–</span>) }]),
    { key: "owes", header: "Reply", nowrap: true, cell: (row) => <OwesBadge owes={row.owes} link /> },
    { key: "tags", header: "Tags", cell: (row) => <Row gap={1}><TagList tags={row.tags} />{row.openLeads > 0 && <Badge tone="good" icon="star">Lead</Badge>}{row.blocked && <Badge tone="bad" icon="x-circle">Do not contact</Badge>}</Row> },
    { key: "emails", header: "Emails", align: "right", cell: (row) => <span title={`${row.emailsIn} received, ${row.emailsOut} sent`}>{(row.emailsIn + row.emailsOut).toLocaleString("en")}</span> },
    { key: "last", header: "Last contact", nowrap: true, cell: (row) => day(row.lastAt, tz) },
  ];

  return (
    <Stack gap={4}>
      {!fixed && (
        <Card>
          <Stack gap={4}>
            <Row gap={2}>
              <Grow style={{ flexBasis: 220 }}><SearchInput aria-label="Search people" placeholder="Name, address, company or job title" value={query} onChange={setQuery} onSearch={(text) => go({ ...filter, q: text || undefined })} /></Grow>
              <Button icon="filter" aria-expanded={open} onClick={() => setOpen(!open)}>{extra ? `Filters (${extra})` : "Filters"}</Button>
              {Object.keys(filter).length > 0 && <Button variant="ghost" onClick={() => { setQuery(""); go({}); }}>Clear</Button>}
            </Row>
            {open && <PeopleFilters withText={false} filter={filter} onChange={(next) => go({ ...next, q: query || undefined })} choices={choices} />}
          </Stack>
        </Card>
      )}
      <Card
        flush title={title ?? plural(total, "person", "people")}
        actions={<Row gap={2}><Select aria-label="Order" value={sort} options={SORTS} style={{ width: "auto" }} onChange={(event) => go(filter, { sort: event.target.value })} />{total > 0 && <DownloadButton size="sm" filename="people.csv" href={exportHref}>CSV</DownloadButton>}</Row>}
        footer={total > PAGE ? <Pagination page={page} pageCount={Math.ceil(total / PAGE)} onPageChange={(next) => go(filter, { page: next })} summary={plural(total, "person", "people")} /> : undefined}
      >
        {ids.length > 0 && (
          <div style={{ padding: "var(--s-3) var(--s-4)", borderBottom: "1px solid var(--line)" }}>
            <Row gap={2}>
              <strong>{ids.length} selected</strong>
              {choices.tags.length > 0 && <DropdownMenu label="Add a tag" trigger={<Button size="sm" icon="tag" iconEnd="chevron-down" loading={busy}>Add tag</Button>} items={choices.tags.map((tag) => ({ label: tag.name, onSelect: () => void bulk({ do: "tag", tagId: tag.id, on: true }, `Tagged “${tag.name}”`) }))} />}
              {choices.tags.length > 0 && <DropdownMenu label="Take a tag off" trigger={<Button size="sm" iconEnd="chevron-down" loading={busy}>Remove tag</Button>} items={choices.tags.map((tag) => ({ label: tag.name, onSelect: () => void bulk({ do: "tag", tagId: tag.id, on: false }, `Took off “${tag.name}”`) }))} />}
              {ids.length === 2 && <Button size="sm" icon="users" onClick={() => router.push(`/people/merge?a=${ids[0]}&b=${ids[1]}`)}>Merge the two</Button>}
              <Button size="sm" icon="trash" loading={busy} onClick={remove}>Delete</Button>
            </Row>
          </div>
        )}
        <Table caption="People" columns={columns} rows={people} rowKey={(row) => row.id} empty={empty ?? <EmptyState compact icon="search" title="Nobody matches" description="Try fewer words or conditions." />} />
      </Card>
    </Stack>
  );
}
