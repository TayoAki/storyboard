import { getDb, getPerson, peopleTimeline } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { History } from "@/components/people/bits";
import { one, type Params } from "@/components/people/filter";
import { personName, plural } from "@/components/people/format";
import { pageOf, timezoneOf } from "@/components/people/page-data";
import { ButtonGroup, Card, LinkButton, PageHeader, Pagination, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const KINDS = [[undefined, "Everything"], ["mail", "Emails"], ["notes", "Notes"], ["changes", "Changes"]] as const;
const PAGE = 50;

/** Everything on record about one person, page by page. */
export default async function PersonHistoryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Params> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const person = await getPerson(db, account.id, (await params).id);
  if (!person) notFound();
  const query = await searchParams;
  const kind = KINDS.find(([value]) => value === one(query.kind))?.[0];
  const page = pageOf(query);
  const [{ entries, total }, tz] = await Promise.all([peopleTimeline(db, account.id, person.id, { kind, page, pageSize: PAGE }), timezoneOf(account)]);
  const href = (next: { kind?: string; page?: number }) => `/people/${person.id}/history?${new URLSearchParams({ ...(next.kind ? { kind: next.kind } : {}), ...(next.page && next.page > 1 ? { page: String(next.page) } : {}) })}`;
  return (
    <>
      <PageHeader eyebrow={<Link href={`/people/${person.id}`}>{personName(person)}</Link>} title="History" description="Emails both ways, what the app sent, notes and changes. Newest first." />
      <Stack gap={4}>
        <Row><ButtonGroup label="Show">{KINDS.map(([value, label]) => <LinkButton key={label} size="sm" href={href({ kind: value })} variant={value === kind ? "primary" : "secondary"} aria-current={value === kind ? "true" : undefined}>{label}</LinkButton>)}</ButtonGroup></Row>
        <Card><History entries={entries} tz={tz} empty="Nothing of this kind yet" /></Card>
        {total > PAGE && <Pagination page={page} pageCount={Math.ceil(total / PAGE)} hrefFor={(next) => href({ kind, page: next })} summary={plural(total, "entry", "entries")} />}
      </Stack>
    </>
  );
}
