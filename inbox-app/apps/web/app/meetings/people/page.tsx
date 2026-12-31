import { meetingHref } from "@app/core";
import { meetingsInReach, peopleIn } from "@app/db";
import Link from "next/link";
import { MEETING_LINKS } from "@/components/meetings/links";
import { loadAccount, oneParam, pageOf, whenLabel, type Search } from "@/components/meetings/load";
import styles from "@/components/meetings/meetings.module.css";
import { Button, Card, EmptyState, Field, Input, PageHeader, Pagination, SectionNav, SimpleTable, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
const PAGE = 40;

/** Everyone you met or will meet. */
export default async function MeetingPeoplePage({ searchParams }: { searchParams: Search }) {
  const base = await loadAccount();
  if (!base) return null;
  const params = await searchParams;
  const [query, page] = [oneParam(params.q) ?? "", pageOf(oneParam(params.page))];
  const words = query.toLowerCase();
  const people = peopleIn(await meetingsInReach(base.db, base.account.id)).filter((person) => !words || person.email.includes(words) || person.name.toLowerCase().includes(words));
  return (
    <>
      <PageHeader title="People you meet" eyebrow="Meetings" description="From the meetings of the last two years and the coming one. Names are the ones in your calendar; nothing is looked up elsewhere." />
      <SectionNav label="Meetings" links={MEETING_LINKS} />
      <Stack gap={5}>
        <form action="/meetings/people"><Stack gap={3}><Field label="Name or address"><Input type="search" name="q" defaultValue={query} maxLength={200} /></Field><div><Button type="submit" icon="search">Search</Button></div></Stack></form>
        {people.length === 0 ? <EmptyState icon="users" title={query ? "Nobody found" : "Nobody yet"} description="People appear here when they are in one of your meetings." /> : (
          <Card flush footer={<Pagination page={page} pageCount={Math.max(1, Math.ceil(people.length / PAGE))} hrefFor={(next) => `/meetings/people?${new URLSearchParams({ q: query, page: String(next) })}`} summary={`${people.length} ${people.length === 1 ? "person" : "people"}`} />}>
            <SimpleTable caption="People" columns={[{ header: "Person" }, { header: "Past", align: "right" }, { header: "Last met" }, { header: "Next" }]} rows={people.slice((page - 1) * PAGE, page * PAGE).map((person) => ({ key: person.email, cells: [
              <><Link href={`/meetings/people/${encodeURIComponent(person.email)}`}>{person.name || person.email}</Link>{person.name && <div className="ui-muted">{person.email}</div>}</>,
              person.past,
              person.last ? <Link className={styles.nowrap} href={meetingHref(person.last.ref)}>{whenLabel(person.last, base.zone)}</Link> : <span className="ui-muted">Not yet</span>,
              person.next ? <Link className={styles.nowrap} href={meetingHref(person.next.ref)}>{whenLabel(person.next, base.zone)}</Link> : <span className="ui-muted">Nothing planned</span>,
            ] }))} />
          </Card>
        )}
      </Stack>
    </>
  );
}
