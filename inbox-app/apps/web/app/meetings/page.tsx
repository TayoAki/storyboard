import { addDays, startOfDay } from "@app/core";
import { listMeetings } from "@app/db";
import Link from "next/link";
import { HelpLink } from "@/components/help/HelpLink";
import { MeetingList } from "@/components/meetings/MeetingList";
import { SampleMeetings } from "@/components/meetings/forms";
import { MEETING_LINKS } from "@/components/meetings/links";
import { isOver, loadAccount, oneParam, type Search } from "@/components/meetings/load";
import { RecorderCards } from "@/components/recorder/RecorderCards";
import { EmptyState, LinkButton, PageHeader, Row, SectionNav, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
const SPANS = [14, 30, 90];

/** Meetings from today on. */
export default async function MeetingsPage({ searchParams }: { searchParams: Search }) {
  const base = await loadAccount();
  if (!base) return null;
  const { account, db, zone, today } = base;
  const asked = Number(oneParam((await searchParams).days));
  const days = SPANS.includes(asked) ? asked : 14;
  const all = await listMeetings(db, account.id, { from: startOfDay(today, zone), to: startOfDay(addDays(today, days), zone) });
  const [over, coming] = [all.filter(isOver), all.filter((meeting) => !isOver(meeting) && meeting.state !== "gone")];
  return (
    <>
      <PageHeader title="Meetings" description="Record the call, get the notes, and keep what was decided and who does what." actions={<><HelpLink article="meetings" /><LinkButton variant="primary" icon="plus" href="/meetings/new">Add a meeting</LinkButton></>} />
      <SectionNav label="Meetings" links={MEETING_LINKS} />
      <Stack gap={5}>
        <RecorderCards db={db} accountId={account.id} zone={zone} today={today} />
        <Row><span className="ui-muted">Show the next</span>{SPANS.map((span) => <LinkButton key={span} size="sm" variant={span === days ? "primary" : "secondary"} aria-current={span === days ? "true" : undefined} href={`/meetings?days=${span}`}>{span} days</LinkButton>)}</Row>
        {coming.length > 0 ? <MeetingList meetings={coming} zone={zone} today={today} /> : (
          <EmptyState icon="calendar" title={`No meetings in the next ${days} days`} description={<>Events in <Link href="/calendar">your calendar</Link> appear here when someone else is in them. For anything else, add a meeting by hand.</>} action={account.provider === "sandbox" ? <SampleMeetings /> : undefined} />
        )}
        {over.length > 0 && <><h2 style={{ margin: 0, fontSize: "var(--text-lg)" }}>Earlier today</h2><MeetingList meetings={over} zone={zone} today={today} /></>}
      </Stack>
    </>
  );
}
