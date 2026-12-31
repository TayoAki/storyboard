import { meetingHref } from "@app/core";
import { getMeetingSettings, latestBrief, latestFinishedBrief } from "@app/db";
import Link from "next/link";
import { AutoRefresh } from "@/components/Buttons";
import { HelpLink } from "@/components/help/HelpLink";
import { BriefView } from "@/components/meetings/Brief";
import { DeleteBriefButton, PrepareButton } from "@/components/meetings/forms";
import { loadMeeting, whenLabel } from "@/components/meetings/load";
import { Alert, DateTime, EmptyState, LinkButton, PageHeader, Row, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

/** What your own emails with these people say, before you meet them. */
export default async function PreparePage({ params }: { params: Promise<{ id: string }> }) {
  const base = await loadMeeting(params);
  if (!base) return null;
  const { account, db, zone, meeting } = base;
  const newest = meeting.id ? await latestBrief(db, account.id, meeting.id) : null;
  const waiting = newest?.status === "queued" || newest?.status === "working";
  const brief = newest?.status === "done" ? newest : meeting.id ? await latestFinishedBrief(db, account.id, meeting.id) : null;
  const { monthsBack } = await getMeetingSettings(db, account.id);
  return (
    <>
      <PageHeader eyebrow="Prepare" title={meeting.title} description={whenLabel(meeting, zone)} actions={<><HelpLink article="prepare-a-meeting" /><LinkButton icon="arrow-left" href={meetingHref(meeting.ref)}>Back to the meeting</LinkButton></>} />
      <Stack gap={5}>
        {waiting && <><AutoRefresh seconds={2} /><Alert tone="info" title="Reading your emails with these people">This usually takes less than a minute. You can leave this page.</Alert></>}
        {newest?.status === "failed" && <Alert tone="bad" title="It could not be prepared">{newest.error}{brief && " The one before is shown below."}</Alert>}
        {meeting.people.length === 0 ? <EmptyState icon="users" title="Nobody else is in this meeting" description="A preparation is written from your emails with the people in a meeting, so there is nothing to read here." />
          : brief ? (
            <>
              <Row><PrepareButton meetingRef={meeting.ref} again waiting={waiting} /><DeleteBriefButton meetingRef={meeting.ref} /><span className="ui-muted">Written <DateTime value={brief.finishedAt ?? brief.createdAt} />. Newer emails are not in it.</span></Row>
              <BriefView brief={brief} people={meeting.people} />
            </>
          ) : (
            <EmptyState icon="mail" title="Not prepared yet" description={<>The app looks through your emails of the last {monthsBack === 1 ? "month" : `${monthsBack} months`} with the people in this meeting and picks out questions, promises and facts, each with its email. The text of up to 24 emails goes to the AI service. Whose mail it may read is in <Link href="/meetings/settings">the settings</Link>.</>} action={<PrepareButton meetingRef={meeting.ref} again={false} waiting={waiting} />} />
          )}
      </Stack>
    </>
  );
}
