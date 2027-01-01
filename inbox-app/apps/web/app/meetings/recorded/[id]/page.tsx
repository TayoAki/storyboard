import { clock, dayLabel, lengthLabel, meetingHref, transcriptText, wallParts } from "@app/core";
import { closeAbandoned, getMeeting, getRecording, listMeetingFollowUps, meetingContent, recordingLines } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/Buttons";
import { HelpLink } from "@/components/help/HelpLink";
import { FollowUps } from "@/components/meetings/FollowUpForm";
import { loadAccount, personName, readId } from "@/components/meetings/load";
import { ActionLine } from "@/components/meetings/Outcomes";
import styles from "@/components/meetings/meetings.module.css";
import { RecordingActions } from "@/components/recorder/buttons";
import { Transcript } from "@/components/recorder/Transcript";
import "@/components/recorder/recorder.css";
import { Alert, Card, EmptyState, LinkButton, PageHeader, Spinner, Row, Stack } from "@/components/ui";
import { currentSession } from "@/lib/account";

export const dynamic = "force-dynamic";
const At = ({ ms }: { ms: number }) => <a className="rec-at" href={`#at-${ms}`} title="Go to where this was said">{clock(ms)}</a>;

/** One recorded meeting: what it came to, and every word. */
export default async function RecordedMeetingPage({ params }: { params: Promise<{ id: string }> }) {
  const base = await loadAccount();
  if (!base) return null;
  const { db, account, zone, today } = base;
  const id = readId((await params).id);
  await closeAbandoned(db, account.id);
  const recording = await getRecording(db, account.id, id);
  const meeting = recording && (await getMeeting(db, account.id, recording.meetingId));
  if (!recording || !meeting) notFound();
  const [lines, content, followUps, session] = await Promise.all([recordingLines(db, account.id, id), meetingContent(db, account.id, meeting.id), listMeetingFollowUps(db, account.id, meeting.id!), currentSession()]);
  const canChange = session?.mailbox?.role !== "viewer";
  const decisions = content.decisions.filter((one) => one.from?.recordingId === id);
  const actions = content.actions.filter((one) => one.from?.recordingId === id);
  const { day, time } = wallParts(recording.startedAt, zone);
  const live = recording.status === "recording";
  const writing = recording.status === "queued" || recording.status === "working";
  const noted = recording.overview !== "" || decisions.length + actions.length + recording.questions.length > 0;
  return (
    <>
      <PageHeader eyebrow="Recorded meeting" title={meeting.title} description={`${dayLabel(day, true)}, ${time}, ${lengthLabel(recording.seconds)}${meeting.people.length ? `, with ${meeting.people.slice(0, 3).map(personName).join(", ")}${meeting.people.length > 3 ? ` and ${meeting.people.length - 3} more` : ""}` : ""}`} actions={<>
        <HelpLink article="record-a-meeting" />
        <LinkButton icon="calendar" href={meetingHref(meeting.ref)}>The meeting</LinkButton>
        {!live && !writing && <LinkButton icon="reply" variant="primary" href={meetingHref(meeting.ref, "follow-up")}>Write a follow-up</LinkButton>}
      </>} />
      {(live || writing) && <AutoRefresh seconds={live ? 4 : 2} />}
      <Stack gap={5}>
        {live && <Alert tone="info" title="Still recording">What is said appears below a few seconds later. The summary follows when you press Finish.</Alert>}
        {writing && <Card><Row gap={3}><Spinner size="sm" /><span>Writing the summary and the action items. This takes less than a minute for most meetings.</span></Row></Card>}
        {recording.status === "failed" && <Alert tone="bad" title="There are no notes yet">{recording.error}</Alert>}
        {recording.status === "done" && recording.aiSkipped && <Alert tone="info">{recording.aiSkipped}</Alert>}
        {noted && !live && (
          <>
            {recording.overview && <Card title="Summary"><p className="rec-overview">{recording.overview}</p></Card>}
            {decisions.length > 0 && <Card title="Decided"><ul className="rec-points">{decisions.map((one) => <li key={one.id}><span className={one.reversedAt ? styles.done : undefined}>{one.text}</span> <At ms={one.from!.atMs} /></li>)}</ul></Card>}
            {actions.length > 0 && <Card title="Action items"><ul className={styles.lines}>{actions.map((one) => <li key={one.id}><ActionLine action={one} today={today} people={meeting.people} /></li>)}</ul></Card>}
            {recording.questions.length > 0 && <Card title="Still open"><ul className="rec-points">{recording.questions.map((one) => <li key={`${one.atMs}${one.text}`}>{one.text} <At ms={one.atMs} /></li>)}</ul></Card>}
            <FollowUps followUps={followUps} back={`/meetings/recorded/${id}`} />
            <p className="ui-muted" style={{ margin: 0 }}>Written by the AI. Each point leads to the moment it was said; check names, dates and figures there.{recording.unproven > 0 && ` ${recording.unproven} ${recording.unproven === 1 ? "point was" : "points were"} left out because nobody said it in the recording.`} Something missing? <Link href={meetingHref(meeting.ref)}>Add it to the meeting</Link>.</p>
          </>
        )}
        <Card title="Transcript">
          {lines.length ? <Transcript id={id} lines={lines} people={meeting.people} canChange={canChange && !live} /> : <EmptyState icon="mic" title={live ? "Nobody has spoken yet" : "Nothing was heard"} description={live ? "Keep this page open, or go on using the app." : "The microphone or the call was silent."} />}
        </Card>
        {canChange && !live && <RecordingActions id={id} title={meeting.title} text={transcriptText(lines, meeting.people)} again={!writing && lines.length > 0} />}
      </Stack>
    </>
  );
}
