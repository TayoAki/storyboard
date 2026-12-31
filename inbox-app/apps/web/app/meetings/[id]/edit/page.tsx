import { addDays, meetingHref, startOfDay, wallParts } from "@app/core";
import { listMeetings } from "@app/db";
import { AttachForm, OwnMeetingForm } from "@/components/meetings/forms";
import { dayIn, loadMeeting, whenLabel } from "@/components/meetings/load";
import { Alert, Card, EmptyState, LinkButton, PageHeader, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
const AROUND = 60;

/** Change a meeting typed by hand, or move what was written to another meeting. */
export default async function EditMeetingPage({ params }: { params: Promise<{ id: string }> }) {
  const base = await loadMeeting(params);
  if (!base) return null;
  const { account, db, zone, meeting } = base;
  const day = dayIn(meeting, zone);
  const near = (await listMeetings(db, account.id, { from: startOfDay(addDays(day, -AROUND), zone), to: startOfDay(addDays(day, AROUND), zone) })).filter((one) => one.ref !== meeting.ref && one.state !== "gone");
  // The same series and the same people first: that is most likely the one it became.
  const people = new Set(meeting.people.map((person) => person.email));
  const score = (one: (typeof near)[number]) => (meeting.seriesRef && one.seriesRef === meeting.seriesRef ? 2 : 0) + (one.title === meeting.title ? 2 : 0) + (one.people.some((person) => people.has(person.email)) ? 1 : 0);
  const options = near.map((one) => ({ one, score: score(one), away: Math.abs(one.start.getTime() - meeting.start.getTime()) })).sort((a, b) => b.score - a.score || a.away - b.away).slice(0, 60);
  const [start, end] = [wallParts(meeting.start, zone), wallParts(meeting.end, zone)];
  return (
    <>
      <PageHeader eyebrow="Meetings" title={meeting.origin === "own" ? "Change the meeting" : "Move what is written"} description={`${meeting.title}, ${whenLabel(meeting, zone)}`} actions={<LinkButton icon="arrow-left" href={meetingHref(meeting.ref)}>Back to the meeting</LinkButton>} />
      <Stack gap={5}>
        {meeting.origin === "own" && meeting.id && <OwnMeetingForm id={meeting.id} zone={zone.replace(/_/g, " ")} initial={{ title: meeting.title, day: start.day, startTime: start.time, endTime: end.time, location: meeting.location, people: meeting.people.map((person) => person.email) }} />}
        {meeting.event && <Alert tone="info" actions={<LinkButton size="sm" href={`/calendar/events/${encodeURIComponent(meeting.event.id)}`}>Open the event</LinkButton>}>The title, time and people of this meeting come from the calendar. Change them there.</Alert>}
        {!meeting.id ? <EmptyState icon="edit" title="Nothing is written for this meeting" description="So there is nothing to move." /> : (
          <Card title="Put it with another meeting" description={`Meetings up to ${AROUND} days before or after, the most likely first. This one disappears from the list afterwards${meeting.event ? " unless it is in your calendar" : ""}.`}>
            {options.length === 0 ? <span className="ui-muted">There is no other meeting near this date.</span> : <AttachForm id={meeting.id} options={options.map(({ one }) => ({ ref: one.ref, label: `${one.title}, ${whenLabel(one, zone)}` }))} />}
          </Card>
        )}
      </Stack>
    </>
  );
}
