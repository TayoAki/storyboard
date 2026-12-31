import { BRIEF_LIMITS } from "@app/core";
import { BRIEF_DAILY_LIMIT, getMeetingSettings } from "@app/db";
import Link from "next/link";
import { MeetingSettingsForm } from "@/components/meetings/forms";
import { MEETING_LINKS } from "@/components/meetings/links";
import { loadAccount } from "@/components/meetings/load";
import { Card, PageHeader, SectionNav, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function MeetingSettingsPage() {
  const base = await loadAccount();
  if (!base) return null;
  return (
    <>
      <PageHeader title="Meeting settings" eyebrow="Meetings" description="What may be read when you prepare a meeting." />
      <SectionNav label="Meetings" links={MEETING_LINKS} />
      <Stack gap={5}>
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
