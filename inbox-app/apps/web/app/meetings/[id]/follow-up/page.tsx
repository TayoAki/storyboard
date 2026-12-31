import { meetingHref } from "@app/core";
import { listMeetingFollowUps, meetingContent } from "@app/db";
import { FollowUpForm, FollowUps } from "@/components/meetings/FollowUpForm";
import { dayIn, isOver, loadMeeting, whenLabel } from "@/components/meetings/load";
import { Alert, LinkButton, PageHeader, Stack } from "@/components/ui";
import { currentUser } from "@/lib/account";

export const dynamic = "force-dynamic";

/** A follow-up email, saved as a draft. */
export default async function FollowUpPage({ params }: { params: Promise<{ id: string }> }) {
  const base = await loadMeeting(params);
  if (!base) return null;
  const { account, db, zone, meeting } = base;
  const content = await meetingContent(db, account.id, meeting.id);
  const followUps = meeting.id ? await listMeetingFollowUps(db, account.id, meeting.id) : [];
  return (
    <>
      <PageHeader eyebrow="Follow-up" title={meeting.title} description={whenLabel(meeting, zone)} actions={<LinkButton icon="arrow-left" href={meetingHref(meeting.ref)}>Back to the meeting</LinkButton>} />
      <Stack gap={5}>
        {!isOver(meeting) && <Alert tone="info">This meeting is not over yet.</Alert>}
        <FollowUps followUps={followUps} back={meetingHref(meeting.ref, "follow-up")} />
        <FollowUpForm meetingRef={meeting.ref} title={meeting.title} day={dayIn(meeting, zone)} people={meeting.people} decisions={content.decisions} actions={content.actions} notes={content.notes} signOff={(await currentUser())?.name ?? ""} />
      </Stack>
    </>
  );
}
