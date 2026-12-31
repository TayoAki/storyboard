import { describeRepeat, meetingHref, parseRepeat } from "@app/core";
import { getCalendarEvent, meetingContent, meetingsOfSeries } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MeetingBadges, MeetingList } from "@/components/meetings/MeetingList";
import { isOver, loadAccount, oneParam, pageOf, readId, whenLabel, type Search } from "@/components/meetings/load";
import styles from "@/components/meetings/meetings.module.css";
import { ActionLine } from "@/components/meetings/Outcomes";
import { Card, EmptyState, LinkButton, PageHeader, Pagination, Row, Section, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
const PAGE = 10;

/** One repeating meeting: open action items from all its dates, and what was written each time. */
export default async function SeriesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Search }) {
  const base = await loadAccount();
  if (!base) return null;
  const { account, db, zone, today } = base;
  const id = readId((await params).id);
  const all = await meetingsOfSeries(db, account.id, id);
  const event = await getCalendarEvent(db, account.id, id);
  if (all.length === 0 && !event) notFound();
  const rule = event?.repeat ? parseRepeat(event.repeat) : null;
  const past = all.filter(isOver).reverse();
  const coming = all.filter((meeting) => !isOver(meeting) && meeting.state !== "gone").slice(0, 3);
  const page = pageOf(oneParam((await searchParams).page));
  const shown = await Promise.all(past.slice((page - 1) * PAGE, page * PAGE).map(async (meeting) => ({ meeting, content: await meetingContent(db, account.id, meeting.id) })));
  const open = (await Promise.all(all.filter((meeting) => meeting.counts.openActions > 0).map(async (meeting) => (await meetingContent(db, account.id, meeting.id)).actions.filter((action) => !action.doneAt).map((action) => ({ action, meeting }))))).flat();
  return (
    <>
      <PageHeader eyebrow="Repeating meetings" title={event?.title ?? (past[0] ?? all[0]!).title} description={rule?.ok ? describeRepeat(rule.rule) : event ? "It does not repeat any more." : "The event was deleted from your calendar. What you wrote is still here."} actions={event ? <LinkButton icon="calendar" href={`/calendar/events/${encodeURIComponent(event.id)}`}>Open in the calendar</LinkButton> : undefined} />
      <Stack gap={6}>
        {open.length > 0 && <Card title="Still open"><ul className={styles.lines}>{open.map(({ action, meeting }) => <li key={action.id}><ActionLine action={action} today={today} people={meeting.people} source={{ ref: meeting.ref, title: meeting.title, when: whenLabel(meeting, zone) }} /></li>)}</ul></Card>}
        <Section title="Coming up">{coming.length ? <MeetingList meetings={coming} zone={zone} today={today} /> : <EmptyState compact icon="calendar" title="No more dates" />}</Section>
        <Section title="What was written">
          {shown.length === 0 ? <EmptyState compact icon="edit" title="It has not taken place yet" /> : (
            <Stack gap={4}>
              {shown.map(({ meeting, content }) => (
                <Card key={meeting.ref} title={<Link href={meetingHref(meeting.ref)}>{whenLabel(meeting, zone)}</Link>}>
                  <Stack gap={3}>
                    <Row><MeetingBadges meeting={meeting} /></Row>
                    {content.decisions.length > 0 && <div><strong>Decisions</strong><ul style={{ margin: 0, paddingLeft: "1.2em" }}>{content.decisions.map((one) => <li key={one.id} className={one.reversedAt ? styles.done : undefined}>{one.text}</li>)}</ul></div>}
                    {content.notes.map((note) => <div key={note.id} className={styles.text}>{note.body.length > 600 ? `${note.body.slice(0, 600)}…` : note.body}</div>)}
                    {content.notes.length + content.decisions.length === 0 && <span className="ui-muted">Nothing was written down.</span>}
                  </Stack>
                </Card>
              ))}
              <Pagination page={page} pageCount={Math.max(1, Math.ceil(past.length / PAGE))} hrefFor={(next) => `/meetings/series/${encodeURIComponent(id)}?page=${next}`} summary={`${past.length} past ${past.length === 1 ? "date" : "dates"}`} />
            </Stack>
          )}
        </Section>
      </Stack>
    </>
  );
}
