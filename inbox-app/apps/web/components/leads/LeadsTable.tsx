"use client";

import type { Lead360, LeadFilter, LeadSort, LeadStage, LostReason } from "@app/db";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, Card, Checkbox, DownloadButton, EmptyState, Field, Grid, Pagination, Row, SearchInput, Select, Stack, Table, type Column } from "@/components/ui";
import { day, money, plainDay, plural } from "@/components/people/format";
import { LEAD_SORT_WORDS, paramsFromLeadFilter } from "./filter";
import { StageSelect } from "./MoveLead";

const PAGE = 50;

export function LeadsTable({ leads, total, page, filter, sort, stages, reasons, owners, sources, tz, today }: {
  leads: Lead360[]; total: number; page: number; filter: LeadFilter; sort: LeadSort; stages: LeadStage[]; reasons: LostReason[]; owners: { id: string; name: string }[]; sources: string[]; tz: string; today: string;
}) {
  const router = useRouter();
  const [query, setQuery] = useState(filter.q ?? "");
  const go = (patch: Partial<LeadFilter>, more: { sort?: string; page?: number } = {}) => router.push(`/leads/list${paramsFromLeadFilter({ ...filter, q: query || undefined, ...patch }, { sort: more.sort ?? sort, page: more.page })}`);
  const columns: Column<Lead360>[] = [
    { key: "title", header: "Lead", cell: (row) => <div style={{ minWidth: 180, overflowWrap: "anywhere" }}><Link href={`/leads/${row.id}`}><strong>{row.title}</strong></Link><div className="ui-muted"><Link href={`/people/${row.contactId}`}>{row.contactName ?? row.email}</Link>{row.companyName && row.companyName !== row.title ? ` · ${row.companyName}` : ""}</div></div> },
    { key: "stage", header: "Stage", cell: (row) => <><StageSelect lead={row} stages={stages} reasons={reasons} />{row.lostReason && <div className="ui-muted">{row.lostReason}</div>}</> },
    { key: "value", header: "Value", align: "right", nowrap: true, cell: (row) => money(row.valueCents, row.currency) },
    { key: "next", header: "Next step", cell: (row) => (row.nextStep || row.nextStepOn ? <div style={{ minWidth: 120 }}>{row.nextStep}{row.nextStepOn && <div><Badge tone={row.kind === "open" && row.nextStepOn < today ? "bad" : "neutral"}>{plainDay(row.nextStepOn)}</Badge></div>}</div> : <span className="ui-muted">–</span>) },
    { key: "source", header: "Source", cell: (row) => row.source }, { key: "owner", header: "Owner", cell: (row) => row.ownerName ?? <span className="ui-muted">Nobody</span> },
    { key: "last", header: "Last contact", nowrap: true, cell: (row) => day(row.lastAt, tz) }, { key: "created", header: "Came in", nowrap: true, cell: (row) => day(row.createdAt, tz) },
  ];
  return (
    <Stack gap={4}>
      <Card>
        <Stack gap={3}>
          <Grid min={170} gap={3}>
            <Field label="Search"><SearchInput placeholder="Lead, person, company" value={query} onChange={setQuery} onSearch={(text) => go({ q: text || undefined })} /></Field>
            <Field label="Status"><Select value={filter.state ?? ""} onChange={(event) => go({ state: (event.target.value || undefined) as LeadFilter["state"], stageId: undefined })} options={[{ value: "", label: "All" }, { value: "open", label: "Open" }, { value: "won", label: "Won" }, { value: "lost", label: "Lost" }]} /></Field>
            <Field label="Stage"><Select value={filter.stageId ?? ""} onChange={(event) => go({ stageId: event.target.value || undefined, state: undefined })} options={[{ value: "", label: "Any stage" }, ...stages.map((stage) => ({ value: stage.id, label: stage.name }))]} /></Field>
            <Field label="Source"><Select value={filter.source ?? ""} onChange={(event) => go({ source: event.target.value || undefined })} options={[{ value: "", label: "Any source" }, ...sources.map((source) => ({ value: source, label: source }))]} /></Field>
            <Field label="Owner"><Select value={filter.ownerId ?? ""} onChange={(event) => go({ ownerId: event.target.value || undefined })} options={[{ value: "", label: "Anybody" }, { value: "none", label: "Nobody yet" }, ...owners.map((owner) => ({ value: owner.id, label: owner.name }))]} /></Field>
            <Field label="Order"><Select value={sort} onChange={(event) => go({}, { sort: event.target.value })} options={Object.entries(LEAD_SORT_WORDS).map(([value, label]) => ({ value, label }))} /></Field>
          </Grid>
          <Row><Checkbox label="Only with a next step due today or earlier" checked={Boolean(filter.dueBy)} onChange={(event) => go({ dueBy: event.target.checked ? today : undefined, ...(event.target.checked ? { state: "open" as const, stageId: undefined } : {}) })} /></Row>
        </Stack>
      </Card>
      <Card flush title={plural(total, "lead")} actions={total > 0 ? <DownloadButton size="sm" filename="leads.csv" href={`/api/leads/export${paramsFromLeadFilter(filter, { sort })}`}>CSV</DownloadButton> : undefined}
        footer={total > PAGE ? <Pagination page={page} pageCount={Math.ceil(total / PAGE)} onPageChange={(next) => go({}, { page: next })} summary={plural(total, "lead")} /> : undefined}>
        <Table caption="Leads" columns={columns} rows={leads} rowKey={(row) => row.id} empty={<EmptyState compact icon="search" title="No lead matches" />} />
      </Card>
    </Stack>
  );
}
