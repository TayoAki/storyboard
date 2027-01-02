import { BRIEF_LIMITS, lengthLabel } from "@app/core";
import { BRIEF_DAILY_LIMIT, getMeetingSettings, getRecordSettings, notetakerUse } from "@app/db";
import Link from "next/link";
import { MeetingSettingsForm } from "@/components/meetings/forms";
import { MEETING_LINKS } from "@/components/meetings/links";
import { loadAccount } from "@/components/meetings/load";
import { notetakerChoice } from "@/components/recorder/choice";
import { RecordSettingsForm } from "@/components/recorder/buttons";
import { Card, PageHeader, SectionNav, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function MeetingSettingsPage() {
  const base = await loadAccount();
  if (!base) return null;
  const use = await notetakerUse(base.db, base.account.id);
  return (
    <>
      <PageHeader title="Meeting settings" eyebrow="Meetings" description="What is recorded and written for you, and what may be read when you prepare a meeting." />
      <SectionNav label="Meetings" links={MEETING_LINKS} />
      <Stack gap={5}>
        <Card title="Recording" id="recording"><RecordSettingsForm initial={await getRecordSettings(base.db, base.account.id)} notetaker={notetakerChoice(use)} /></Card>
        <Card title="What a recording keeps">
          <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
            <li>The words, who said them as far as it is known, and when. Never the sound.</li>
            <li>The words are found by the connected AI, or on your computer if you chose that under <Link href="/mail/settings/voice">Voice</Link>.</li>
            {use.ready && <li>The notetaker is run by Recall.ai. It hears the call and writes down the words there. We fetch them and then have everything deleted, at the latest after a day. This month it has listened for {use.seconds ? lengthLabel(use.seconds) : "0 min"} of {use.hours} hours.</li>}
            <li>Everyone who can open this mailbox can read them. Old ones can be <Link href="/privacy-choices/retention">removed by themselves</Link>.</li>
          </ul>
        </Card>
        <Card title="Preparing"><MeetingSettingsForm initial={await getMeetingSettings(base.db, base.account.id)} /></Card>
        <Card title="What a preparation reads">
          <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
            <li>Only when you press the button. Nothing is prepared by itself.</li>
            <li>Up to {BRIEF_LIMITS.emails} emails, and the first {BRIEF_LIMITS.charsPerEmail.toLocaleString("en-US")} characters of each, with up to {BRIEF_LIMITS.people} people of the meeting. That text goes to the AI service.</li>
            <li>Only emails that one of these people wrote to you, or that you wrote to them.</li>
            <li>It counts towards your <Link href="/settings">daily AI budget</Link>, and at most {BRIEF_DAILY_LIMIT} are made in 24 hours.</li>
          </ul>
        </Card>
      </Stack>
    </>
  );
}
