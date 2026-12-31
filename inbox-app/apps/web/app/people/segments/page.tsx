import { describePeopleFilter } from "@app/core";
import { getDb, listPeopleSegments } from "@app/db";
import Link from "next/link";
import { plural } from "@/components/people/format";
import { filterChoices } from "@/components/people/page-data";
import { PeopleNav } from "@/components/people/PeopleNav";
import { Card, EmptyState, Grow, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const names = (list: { id: string; name: string }[]) => Object.fromEntries(list.map((entry) => [entry.id, entry.name]));

/** Saved sets of conditions. Who is in one is worked out each time it is opened. */
export default async function SegmentsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const [segments, choices] = await Promise.all([listPeopleSegments(getDb(), account.id), filterChoices(account.id)]);
  return (
    <>
      <PageHeader title="Segments" description="People who meet conditions you choose. A segment is always up to date." actions={<LinkButton variant="primary" icon="plus" href="/people/segments/new">New segment</LinkButton>} />
      <PeopleNav />
      {segments.length === 0 ? (
        <EmptyState icon="filter" title="No segments yet" description="For example: suppliers you have not been in touch with for 90 days." action={<LinkButton href="/people/segments/new">Make the first one</LinkButton>} />
      ) : (
        <Card>
          <Stack gap={4} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {segments.map((segment) => (
              <li key={segment.id}>
                <Row gap={3}><Grow style={{ flexBasis: 240 }}><Link href={`/people/segments/${segment.id}`}><strong>{segment.name}</strong></Link><div className="ui-muted">{describePeopleFilter(segment.filter, { tags: names(choices.tags), companies: names(choices.companies), fields: names(choices.fields) })}</div></Grow><span>{plural(segment.people, "person", "people")}</span></Row>
              </li>
            ))}
          </Stack>
        </Card>
      )}
    </>
  );
}
