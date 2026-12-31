import { getDb, getPeopleImport } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ApiButton } from "@/components/Buttons";
import { one, type Params } from "@/components/people/filter";
import { dayTime, plural } from "@/components/people/format";
import { pageOf, timezoneOf } from "@/components/people/page-data";
import { Alert, Badge, ButtonGroup, Card, EmptyState, Grid, LinkButton, PageHeader, Pagination, Row, SimpleTable, Stack, StatCard, type Tone } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const PAGE = 50;
const OUTCOME: Record<string, [string, Tone]> = { created: ["New", "good"], updated: ["Updated", "info"], skipped: ["Left out", "warn"], undone: ["Taken out again", "neutral"], kept: ["Kept", "good"] };

/** What became of every line of an imported file. */
export default async function ImportResultPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Params> }) {
  const account = await currentAccount();
  if (!account) return null;
  const query = await searchParams;
  const outcome = one(query.show) && Object.hasOwn(OUTCOME, one(query.show)!) ? one(query.show) : undefined;
  const page = pageOf(query);
  const [result, tz] = await Promise.all([getPeopleImport(getDb(), account.id, (await params).id, { outcome, page, pageSize: PAGE }), timezoneOf(account)]);
  if (!result) notFound();
  const { info, rows, total } = result;
  const href = (show?: string, next = 1) => `/people/import/${info.id}?${new URLSearchParams({ ...(show ? { show } : {}), ...(next > 1 ? { page: String(next) } : {}) })}`;
  const shown = info.status === "undone" ? ["undone", "kept", "updated", "skipped"] : ["created", "updated", "skipped"];
  return (
    <>
      <PageHeader eyebrow={<Link href="/people/import">Import</Link>} title={info.filename} description={`Imported ${dayTime(info.createdAt, tz)}`}
        actions={info.status === "done" && info.created > 0 ? <ApiButton url={`/api/people/import/${info.id}/undo`} size="md" confirm="Take the new people out again? Those you have written with, or made a lead of, stay. Changes to people you already had stay too." confirmLabel="Undo the import">Undo</ApiButton> : undefined} />
      <Stack gap={5}>
        {info.status === "undone" && <Alert tone="info" title={`Undone ${dayTime(info.undoneAt, tz)}`}>People who had become more than a line in this file were kept, and so were the changes to people you already had.</Alert>}
        <Grid min={150}><StatCard label="New" value={info.created} /><StatCard label="Updated" value={info.updated} /><StatCard label="Left out" value={info.skipped} /></Grid>
        <Row><ButtonGroup label="Show">{[undefined, ...shown].map((value) => <LinkButton key={value ?? "all"} size="sm" href={href(value)} variant={value === outcome ? "primary" : "secondary"} aria-current={value === outcome ? "true" : undefined}>{value ? OUTCOME[value]![0] : "All"}</LinkButton>)}</ButtonGroup></Row>
        <Card flush title={plural(total, "line")} footer={total > PAGE ? <Pagination page={page} pageCount={Math.ceil(total / PAGE)} hrefFor={(next) => href(outcome, next)} /> : undefined}>
          <SimpleTable caption="Lines of the file" columns={[{ header: "Line", align: "right" }, { header: "Person" }, { header: "What happened" }]} empty={<EmptyState compact title="No lines of this kind" />}
            rows={rows.map((row) => ({
              key: String(row.line), cells: [row.line, <span key="p" style={{ overflowWrap: "anywhere" }}>{row.contactId ? <Link href={`/people/${row.contactId}`}>{row.name ?? row.email}</Link> : (row.name ?? row.email ?? "–")}{row.name && row.email ? <span className="ui-muted"> {row.email}</span> : null}</span>,
                <span key="o"><Badge tone={OUTCOME[row.outcome]?.[1]}>{OUTCOME[row.outcome]?.[0] ?? row.outcome}</Badge>{row.note && <div className="ui-muted">{row.note}</div>}</span>],
            }))} />
        </Card>
      </Stack>
    </>
  );
}
