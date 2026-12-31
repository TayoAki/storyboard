import { addDays, dayLabel, isRealDay, meetingHref, startOfDay, startOfWeek } from "@app/core";
import { listActions, listMeetings, meetingsById, writtenBetween, type ActionItem, type Decision } from "@app/db";
import Link from "next/link";
import { MeetingList } from "@/components/meetings/MeetingList";
import { MEETING_LINKS } from "@/components/meetings/links";
import { isOver, loadAccount, oneParam, whenLabel, type Search } from "@/components/meetings/load";
import styles from "@/components/meetings/meetings.module.css";
import { ActionLine } from "@/components/meetings/Outcomes";
import { Card, EmptyState, Grid, LinkButton, PageHeader, Row, Section, SectionNav, Stack, StatCard } from "@/components/ui";

export const dynamic = "force-dynamic";

/** One week: what took place, what is not written up, what was decided, and what is late. */
export default async function WeeklyReviewPage({ searchParams }: { searchParams: Search }) {
  const base = await loadAccount();
  if (!base) return null;
  const { account, db, zone, today, weekStart } = base;
  const asked = oneParam((await searchParams).week);
  const first = startOfWeek(isRealDay(asked) ? asked : today, weekStart);
  const next = addDays(first, 7);
  const [from, to] = [startOfDay(first, zone), startOfDay(next, zone)];
  const meetings = await listMeetings(db, account.id, { from, to });
  const over = meetings.filter(isOver);
  const bare = over.filter(({ counts }) => counts.notes + counts.decisions + counts.actions === 0);
  const written = await writtenBetween(db, account.id, from, to);
  const late = (await listActions(db, account.id, { show: "open", owner: "all" })).actions.filter((action) => action.dueOn && action.dueOn < today);
  const following = (await listMeetings(db, account.id, { from: to, to: startOfDay(addDays(next, 7), zone) })).filter((meeting) => meeting.state !== "gone");
  const sources = await meetingsById(db, account.id, [...new Set([...written.decisions, ...written.added, ...written.finished, ...late].map((one) => one.meetingId))]);
  const current = first === startOfWeek(today, weekStart);
  const from_ = (one: Decision | ActionItem) => { const meeting = sources.get(one.meetingId)!; return { ref: meeting.ref, title: meeting.title, when: whenLabel(meeting, zone) }; };
  const lines = (list: ActionItem[]) => <ul className={styles.lines}>{list.map((action) => <li key={action.id}><ActionLine action={action} today={today} people={sources.get(action.meetingId)!.people} source={from_(action)} /></li>)}</ul>;
  return (
    <>
      <PageHeader title="Weekly review" eyebrow="Meetings" description={`${dayLabel(first)} to ${dayLabel(addDays(next, -1))}`} actions={<>
        <LinkButton icon="chevron-left" href={`/meetings/review?week=${addDays(first, -7)}`}>Week before</LinkButton>
        {!current && <LinkButton href="/meetings/review">This week</LinkButton>}
        <LinkButton iconEnd="chevron-right" href={`/meetings/review?week=${next}`}>Week after</LinkButton>
      </>} />
      <SectionNav label="Meetings" links={MEETING_LINKS} />
      <Stack gap={6}>
        <Grid min={150}>
          <StatCard label="Meetings over" value={over.length} />
          <StatCard label="Nothing written down" value={bare.length} />
          <StatCard label="Decisions" value={written.decisions.filter((one) => !one.reversedAt).length} />
          <StatCard label="Action items finished" value={written.finished.length} />
        </Grid>
        {meetings.length === 0 && <EmptyState icon="calendar" title="No meetings this week" />}
        {bare.length > 0 && <Section title="Nothing written down yet" description="Add a line while you still remember."><MeetingList meetings={bare} zone={zone} today={today} /></Section>}
        {written.decisions.length > 0 && <Card title="Decided"><ul className={styles.lines}>{written.decisions.map((one) => { const source = from_(one); return <li key={one.id}><span className={one.reversedAt ? styles.done : undefined}>{one.text}</span><div className="ui-muted"><Link href={meetingHref(source.ref)}>{source.title}</Link>, {source.when}</div></li>; })}</ul></Card>}
        {written.added.length > 0 && <Card title="Action items from this week">{lines(written.added)}</Card>}
        {current && late.length > 0 && <Card title="Late" description="From any week.">{lines(late)}</Card>}
        {following.length > 0 && <Section title="The week after" actions={<Row><LinkButton size="sm" href="/meetings">Everything coming up</LinkButton></Row>}><MeetingList meetings={following} zone={zone} today={today} /></Section>}
      </Stack>
    </>
  );
}
