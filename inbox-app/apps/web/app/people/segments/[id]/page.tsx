import { getDb, getPeopleSegment, listPeople, PEOPLE_SORTS } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { one, type Params } from "@/components/people/filter";
import { filterChoices, pageOf, timezoneOf } from "@/components/people/page-data";
import { PeopleTable } from "@/components/people/PeopleTable";
import { SegmentEditor } from "@/components/people/SegmentEditor";
import { Collapsible, LinkButton, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** Who is in a segment now, and its conditions. */
export default async function SegmentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Params> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const segment = await getPeopleSegment(db, account.id, (await params).id);
  if (!segment) notFound();
  const query = await searchParams;
  const page = pageOf(query);
  const sort = PEOPLE_SORTS.find((entry) => entry === one(query.sort)) ?? "last";
  const [{ people, total }, choices, tz] = await Promise.all([listPeople(db, account.id, segment.filter, { page, sort }), filterChoices(account.id), timezoneOf(account)]);
  return (
    <>
      <PageHeader eyebrow={<Link href="/people/segments">Segments</Link>} title={segment.name} actions={<LinkButton href={`/leads/sequences?segment=${segment.id}`} icon="send">Add to a sequence</LinkButton>} />
      <Stack gap={5}>
        <Collapsible title="Change the conditions"><SegmentEditor key={segment.updatedAt.toISOString()} segment={segment} choices={choices} /></Collapsible>
        <PeopleTable key={`${page}${sort}`} people={people} total={total} page={page} filter={segment.filter} sort={sort} choices={choices} tz={tz} fixed={{ base: `/people/segments/${segment.id}` }} exportHref={`/api/people/export?segment=${segment.id}`} />
      </Stack>
    </>
  );
}
