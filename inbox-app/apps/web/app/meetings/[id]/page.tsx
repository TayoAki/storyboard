import { callLink, describeRepeat, lengthLabel, meetingHref, parseRepeat } from "@app/core";
import { getCalendarEvent, latestFinishedBrief, listMeetingFollowUps, listTemplates, meetingContent, meetingsOfSeries, recentVisits, recordingsOfMeeting } from "@app/db";
import Link from "next/link";
import { HelpLink } from "@/components/help/HelpLink";
import { AgendaCard } from "@/components/meetings/Agenda";
import { FollowUps } from "@/components/meetings/FollowUpForm";
import { DeleteMeetingButton } from "@/components/meetings/forms";
import { isOver, loadMeeting, personName, whenLabel } from "@/components/meetings/load";
import { MeetingBadges } from "@/components/meetings/MeetingList";
import { NotesCard } from "@/components/meetings/Notes";
import { ActionsCard, DecisionsCard } from "@/components/meetings/Outcomes";
import { RecordButton } from "@/components/recorder/buttons";
import { VisitNow } from "@/components/recorder/NotetakerLine";
import { Alert, Card, CodeBlock, DateTime, DescriptionList, LinkButton, PageHeader, Row, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

/** One meeting: a calendar event or one typed by hand, with everything written for it. */
export default async function MeetingPage({ params }: { params: Promise<{ id: string }> }) {
  const base = await loadMeeting(params);
  if (!base) return null;
  const { account, db, zone, today, meeting } = base;
  const content = await meetingContent(db, account.id, meeting.id);
  const templates = await listTemplates(db, account.id);
  const brief = meeting.id ? await latestFinishedBrief(db, account.id, meeting.id) : null;
  const followUps = meeting.id ? await listMeetingFollowUps(db, account.id, meeting.id) : [];
  const recordings = meeting.id ? await recordingsOfMeeting(db, account.id, meeting.id) : [];
  const visit = meeting.id ? (await recentVisits(db, account.id)).find((one) => one.meetingId === meeting.id && one.state !== "cancelled") : undefined;
  const event = meeting.event ? await getCalendarEvent(db, account.id, meeting.event.id) : null;
  const rule = event?.repeat ? parseRepeat(event.repeat) : null;
  const before = meeting.seriesRef ? (await meetingsOfSeries(db, account.id, meeting.seriesRef)).filter((one) => one.start < meeting.start && one.ref !== meeting.ref).at(-1) : undefined;
  const over = isOver(meeting);
  const written = [[content.notes.length, "note"], [content.decisions.length, "decision"], [content.actions.length, "action item"]].filter(([count]) => count).map(([count, name]) => `${count} ${name}${count === 1 ? "" : "s"}`).join(", ");
  const calendarHref = meeting.event && `/calendar/events/${encodeURIComponent(meeting.event.id)}${meeting.event.on ? `?on=${encodeURIComponent(meeting.event.on)}` : ""}`;
  const loose = meeting.state === "gone" || meeting.origin === "own";
  return (
    <>
      <PageHeader eyebrow="Meetings" title={meeting.title} description={whenLabel(meeting, zone)} actions={<>
        <HelpLink article="meeting-notes" />
        <RecordButton meeting={{ ref: meeting.ref, title: meeting.title, link: callLink(meeting.location, meeting.event?.description) }}>Record</RecordButton>
        <LinkButton icon="reply" variant={over ? "primary" : "secondary"} href={meetingHref(meeting.ref, "follow-up")}>Write a follow-up</LinkButton>
        <LinkButton icon="zap" variant={over ? "secondary" : "primary"} href={meetingHref(meeting.ref, "prepare")}>{brief ? "Open the preparation" : "Prepare"}</LinkButton>
      </>} />
      <Stack gap={5}>
        {meeting.state === "gone" && (
          <Alert tone="warn" title="This is not in your calendar any more" actions={<LinkButton size="sm" href={meetingHref(meeting.ref, "edit")}>Move what is written</LinkButton>}>
            The event was deleted, or its date was taken out of the series. Everything you wrote is still here, with the time and people it had. If the meeting was only moved, put your notes with the new one.
          </Alert>
        )}
        {meeting.state === "moved" && <Alert tone="info">The time of this event was changed in the calendar. What you wrote came along.</Alert>}
        <Card>
          <DescriptionList items={[
            { term: "When", detail: <>{whenLabel(meeting, zone)}{rule?.ok && <div className="ui-muted">{describeRepeat(rule.rule)}</div>}</> },
            { term: "People", detail: meeting.people.length === 0 ? "Nobody else" : <Stack gap={1}>{meeting.people.map((person) => <span key={person.email}><Link href={`/meetings/people/${encodeURIComponent(person.email)}`}>{personName(person)}</Link>{person.name && <span className="ui-muted"> {person.email}</span>}</span>)}</Stack> },
            ...(meeting.location ? [{ term: "Place", detail: meeting.location }] : []),
            { term: "Kept in", detail: calendarHref ? <Link href={calendarHref}>Your calendar</Link> : meeting.origin === "own" ? <>Here only, <Link href={meetingHref(meeting.ref, "edit")}>change it</Link></> : "Here only" },
            ...(recordings.length ? [{ term: "Recorded", detail: <Stack gap={1}>{recordings.map((one) => <span key={one.id}><Link href={`/meetings/recorded/${one.id}`}>{one.overview ? "Summary and transcript" : "Transcript"}</Link>, {lengthLabel(one.seconds)}</span>)}</Stack> }] : []),
            ...(visit && visit.state !== "done" ? [{ term: "Notetaker", detail: ["booking", "booked"].includes(visit.state) ? "Joins when the call starts" : <VisitNow visit={visit} /> }] : []),
            ...(brief ? [{ term: "Prepared", detail: <><Link href={meetingHref(meeting.ref, "prepare")}>{brief.items.length} {brief.items.length === 1 ? "line" : "lines"} from {brief.coverage?.emails ?? 0} {brief.coverage?.emails === 1 ? "email" : "emails"}</Link>, <DateTime value={brief.finishedAt ?? brief.createdAt} /></> }] : []),
          ]} />
        </Card>
        {before && (
          <Card title="Last time" actions={<LinkButton size="sm" href={`/meetings/series/${encodeURIComponent(meeting.seriesRef!)}`}>All of them</LinkButton>}>
            <Row><Link href={meetingHref(before.ref)}>{whenLabel(before, zone)}</Link><MeetingBadges meeting={before} /></Row>
          </Card>
        )}
        {meeting.event?.description && <Card title="From the calendar"><CodeBlock>{meeting.event.description}</CodeBlock></Card>}
        <AgendaCard meetingRef={meeting.ref} items={content.agenda} templates={templates} length={meeting.allDay ? null : Math.round((meeting.end.getTime() - meeting.start.getTime()) / 60_000)} />
        <NotesCard meetingRef={meeting.ref} notes={content.notes} />
        <DecisionsCard meetingRef={meeting.ref} decisions={content.decisions} />
        <ActionsCard meetingRef={meeting.ref} actions={content.actions} people={meeting.people} today={today} />
        <FollowUps followUps={followUps} back={meetingHref(meeting.ref)} />
        {loose && meeting.id && <Row><DeleteMeetingButton id={meeting.id} title={meeting.title} written={written} /></Row>}
      </Stack>
    </>
  );
}
