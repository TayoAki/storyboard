import { dayLabel, meetingHref, wallParts } from "@app/core";
import { closeAbandoned, comingCalls, getRecordSettings, listRecordings, meetingsById, type Db } from "@app/db";
import Link from "next/link";
import { People } from "@/components/meetings/MeetingList";
import { Card, LinkButton, Row, Stack } from "@/components/ui";
import { AllowNotices, OfferSwitch, RecordButton, RecordSettingsForm } from "./buttons";
import { RecordedList } from "./RecordedList";
import "./recorder.css";

/** At the top of Meetings: setting it up, then the calls of the next two days and the newest recordings. */
export async function RecorderCards({ db, accountId, zone, today }: { db: Db; accountId: string; zone: string; today: string }) {
  await closeAbandoned(db, accountId);
  const [settings, coming, recorded] = await Promise.all([getRecordSettings(db, accountId), comingCalls(db, accountId), listRecordings(db, accountId, { limit: 3 })]);
  const meetings = await meetingsById(db, accountId, recorded.recordings.map((one) => one.meetingId));
  const anything = { title: "", link: null };
  return (
    <Stack gap={5}>
      {settings.calls === null ? (
        <Card title="Get notes without writing them" description="Record a call or a talk in the room. You get a transcript, a summary, who does what, and a follow-up email ready to check.">
          <Stack gap={4}>
            <RecordSettingsForm initial={settings} setup />
            <Row gap={2}><span className="ui-muted">Or try it once:</span><RecordButton size="sm" meeting={anything}>Record now</RecordButton><RecordButton size="sm" variant="ghost" source="file" meeting={anything}>Use a recording I have</RecordButton></Row>
          </Stack>
        </Card>
      ) : (
        <Card flush title="Up next" description="When a call that is switched on starts, the app asks you once and records." actions={<Row gap={2}><RecordButton size="sm" variant="ghost" source="file" meeting={anything}>Use a recording</RecordButton><RecordButton size="sm" variant="primary" meeting={anything}>Record now</RecordButton></Row>}>
          {coming.length === 0 ? <p className="ui-muted" style={{ margin: 0, padding: "var(--s-4)" }}>No meetings in the next 48 hours.</p> : (
            <ul className="rec-list">
              {coming.map(({ meeting, link, offered }) => {
                const { day, time } = wallParts(meeting.start, zone);
                return (
                  <li key={meeting.ref}>
                    <div><Link href={meetingHref(meeting.ref)}><strong>{meeting.title}</strong></Link><div className="ui-muted">{day === today ? "Today" : dayLabel(day)}, {time}{link && `, ${link.name}`}, <People meeting={meeting} /></div></div>
                    <RecordButton size="sm" variant="ghost" meeting={{ ref: meeting.ref, title: meeting.title, link }}>Record<span className="ui-sr-only"> {meeting.title}</span></RecordButton>
                    <OfferSwitch meetingRef={meeting.ref} title={meeting.title} on={offered} />
                  </li>
                );
              })}
            </ul>
          )}
          <AllowNotices />
        </Card>
      )}
      {recorded.total > 0 && <RecordedList title="Recorded" recordings={recorded.recordings} meetings={meetings} zone={zone} actions={<LinkButton size="sm" href="/meetings/recorded">{recorded.total > 3 ? `All ${recorded.total}` : "Search them"}</LinkButton>} />}
    </Stack>
  );
}
