import { meetingsInReach } from "@app/db";
import { MeetingList } from "@/components/meetings/MeetingList";
import { MEETING_LINKS } from "@/components/meetings/links";
import { isOver, loadAccount, oneParam, pageOf, type Search } from "@/components/meetings/load";
import { Button, EmptyState, Field, Grid, Input, PageHeader, Pagination, SectionNav, Select, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
const PAGE = 30;

/** Meetings of the last two years, newest first. */
export default async function PastMeetingsPage({ searchParams }: { searchParams: Search }) {
  const base = await loadAccount();
  if (!base) return null;
  const params = await searchParams;
  const [query, only, page] = [oneParam(params.q) ?? "", oneParam(params.only) ?? "", pageOf(oneParam(params.page))];
  const words = query.toLowerCase();
  const found = (await meetingsInReach(base.db, base.account.id)).filter(isOver).filter((meeting) => {
    const { counts } = meeting;
    const written = counts.notes + counts.agenda + counts.decisions + counts.actions > 0;
    if (only === "written" && !written) return false;
    if (only === "empty" && written) return false;
    if (only === "open" && counts.openActions === 0) return false;
    if (only === "gone" && meeting.state !== "gone") return false;
    return !words || meeting.title.toLowerCase().includes(words) || meeting.people.some((person) => person.email.includes(words) || person.name.toLowerCase().includes(words));
  }).reverse();
  const address = (next: number) => `/meetings/past?${new URLSearchParams({ ...(query ? { q: query } : {}), ...(only ? { only } : {}), page: String(next) })}`;
  return (
    <>
      <PageHeader title="Past meetings" eyebrow="Meetings" description="The last two years. Notes that are older can still be found under Notes." />
      <SectionNav label="Meetings" links={MEETING_LINKS} />
      <Stack gap={5}>
        <form action="/meetings/past"><Stack gap={3}>
          <Grid min={200}>
            <Field label="Title or person"><Input type="search" name="q" defaultValue={query} maxLength={200} /></Field>
            <Field label="Show"><Select name="only" defaultValue={only} options={[{ value: "", label: "All" }, { value: "written", label: "With something written down" }, { value: "empty", label: "With nothing written down" }, { value: "open", label: "With open action items" }, { value: "gone", label: "Not in the calendar any more" }]} /></Field>
          </Grid>
          <div><Button type="submit" icon="search">Show</Button></div>
        </Stack></form>
        {found.length === 0 ? <EmptyState icon="calendar" title="No past meetings here" description={query || only ? "Try other words, or show all." : "Meetings with other people appear here once they are over."} />
          : <MeetingList meetings={found.slice((page - 1) * PAGE, page * PAGE)} zone={base.zone} today={base.today} footer={<Pagination page={page} pageCount={Math.max(1, Math.ceil(found.length / PAGE))} hrefFor={address} summary={`${found.length} ${found.length === 1 ? "meeting" : "meetings"}`} />} />}
      </Stack>
    </>
  );
}
