import { closeAbandoned, listRecordings, meetingsById, RECORDING_PAGE } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { MEETING_LINKS } from "@/components/meetings/links";
import { loadAccount, oneParam, pageOf, type Search } from "@/components/meetings/load";
import { RecordButton } from "@/components/recorder/buttons";
import { RecordedList } from "@/components/recorder/RecordedList";
import { Button, EmptyState, Field, Input, PageHeader, Pagination, Row, SectionNav, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

/** Every recorded meeting, and a search through all that was said. */
export default async function RecordedPage({ searchParams }: { searchParams: Search }) {
  const base = await loadAccount();
  if (!base) return null;
  const { db, account, zone } = base;
  const params = await searchParams;
  const [query, page] = [(oneParam(params.q) ?? "").slice(0, 200), pageOf(oneParam(params.page))];
  await closeAbandoned(db, account.id);
  const { recordings, total } = await listRecordings(db, account.id, { query, page });
  const meetings = await meetingsById(db, account.id, recordings.map((one) => one.meetingId));
  const empty = { title: "", link: null };
  return (
    <>
      <PageHeader title="Recorded meetings" eyebrow="Meetings" description="What was said, in writing. The sound is never kept." actions={<><HelpLink article="record-a-meeting" /><RecordButton source="file" meeting={empty}>Use a recording</RecordButton><RecordButton variant="primary" meeting={empty}>Record now</RecordButton></>} />
      <SectionNav label="Meetings" links={MEETING_LINKS} />
      <Stack gap={5}>
        {(total > 0 || query) && <form action="/meetings/recorded"><Row gap={3} align="end"><div style={{ flex: "1 1 260px", maxWidth: 460 }}><Field label="Search everything that was said"><Input type="search" name="q" defaultValue={query} maxLength={200} placeholder="A word, a person or a title" /></Field></div><Button type="submit" icon="search">Search</Button></Row></form>}
        {recordings.length === 0
          ? <EmptyState icon="mic" title={query ? "Nothing with these words" : "Nothing recorded yet"} description={query ? "Try another word, or a name." : "Record a call or a talk in the room, or use a recording you already have."} />
          : <RecordedList recordings={recordings} meetings={meetings} zone={zone} footer={<Pagination page={page} pageCount={Math.max(1, Math.ceil(total / RECORDING_PAGE))} hrefFor={(next) => `/meetings/recorded?${new URLSearchParams({ ...(query ? { q: query } : {}), page: String(next) })}`} summary={`${total} ${total === 1 ? "recording" : "recordings"}`} />} />}
      </Stack>
    </>
  );
}
