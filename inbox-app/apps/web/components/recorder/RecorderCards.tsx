import { dayLabel, meetingHref, notetakerCanJoin, wallParts } from "@app/core";
import { callsWithVisits, closeAbandoned, listRecordings, meetingsById, notetakerProblem, type Db } from "@app/db";
import Link from "next/link";
import { AutoRefresh } from "@/components/Buttons";
import { People } from "@/components/meetings/MeetingList";
import { Alert, Card, LinkButton, Row, Stack } from "@/components/ui";
import { AllowNotices, OfferSwitch, RecordButton, RecordSettingsForm } from "./buttons";
import { NotetakerLine, VisitNow, visitMoves } from "./NotetakerLine";
import { notetakerChoice } from "./choice";
import { RecordedList } from "./RecordedList";
import "./recorder.css";

/** At the top of Meetings: setting it up, then the calls of the next two days and the newest recordings. */
export async function RecorderCards({ db, accountId, zone, today }: { db: Db; accountId: string; zone: string; today: string }) {
  await closeAbandoned(db, accountId);
  const [{ settings, use, calls, past }, recorded] = await Promise.all([callsWithVisits(db, accountId), listRecordings(db, accountId, { limit: 3 })]);
  const meetings = await meetingsById(db, accountId, recorded.recordings.map((one) => one.meetingId));
  const stopped = settings.bot ? notetakerProblem(use) : null;
  const moves = past.some((one) => visitMoves(one.state)) || calls.some((one) => visitMoves(one.visit?.state) || (one.joins && one.meeting.start.getTime() - Date.now() < 300_000));
  const anything = { title: "", link: null };
  return (
    <Stack gap={5}>
      {moves && <AutoRefresh seconds={20} />}
      {settings.calls === null ? (
        <Card title="Get notes without writing them" description={`${use.ready ? "A notetaker joins your calls, or you record them yourself." : "Record a call or a talk in the room."} You get a transcript, a summary, who does what, and a follow-up email ready to check.`}>
          <Stack gap={4}>
            <RecordSettingsForm initial={settings} notetaker={notetakerChoice(use)} setup />
            <Row gap={2}><span className="ui-muted">Or try it once:</span><RecordButton size="sm" meeting={anything}>Record now</RecordButton><RecordButton size="sm" variant="ghost" source="file" meeting={anything}>Use a recording I have</RecordButton></Row>
          </Stack>
        </Card>
      ) : (
        <Card flush title="Up next" description={settings.bot && !stopped ? "The notetaker goes to every call that is switched on." : "When a call that is switched on starts, the app asks you once and records."} actions={<Row gap={2}><RecordButton size="sm" variant="ghost" source="file" meeting={anything}>Use a recording</RecordButton><RecordButton size="sm" variant="primary" meeting={anything}>Record now</RecordButton></Row>}>
          {stopped && <div style={{ padding: "var(--s-3) var(--s-4)" }}><Alert tone="warn">{stopped}</Alert></div>}
          {calls.length === 0 ? <p className="ui-muted" style={{ margin: 0, padding: "var(--s-4)" }}>No meetings in the next 48 hours.</p> : (
            <ul className="rec-list">
              {calls.map((call) => {
                const { meeting, link, offered } = call;
                const { day, time } = wallParts(meeting.start, zone);
                return (
                  <li key={meeting.ref}>
                    <div><Link href={meetingHref(meeting.ref)}><strong>{meeting.title}</strong></Link><div className="ui-muted">{day === today ? "Today" : dayLabel(day)}, {time}{link && `, ${link.name}`}, <People meeting={meeting} /></div>{settings.bot && !stopped && <NotetakerLine call={call} zone={zone} />}</div>
                    <RecordButton size="sm" variant="ghost" meeting={{ ref: meeting.ref, title: meeting.title, link }}>Record<span className="ui-sr-only"> {meeting.title}</span></RecordButton>
                    <OfferSwitch meetingRef={meeting.ref} title={meeting.title} on={offered} bot={settings.bot && !stopped && notetakerCanJoin(link)} />
                  </li>
                );
              })}
            </ul>
          )}
          {past.length > 0 && (
            <ul className="rec-list rec-past" aria-label="Calls that are over">
              {past.map((one) => <li key={one.id}><div><Link href={meetingHref(one.meetingId)}><strong>{one.title}</strong></Link><div><VisitNow visit={one} /></div></div></li>)}
            </ul>
          )}
          {(!settings.bot || stopped) && <AllowNotices />}
        </Card>
      )}
      {recorded.total > 0 && <RecordedList title="Recorded" recordings={recorded.recordings} meetings={meetings} zone={zone} actions={<LinkButton size="sm" href="/meetings/recorded">{recorded.total > 3 ? `All ${recorded.total}` : "Search them"}</LinkButton>} />}
    </Stack>
  );
}
