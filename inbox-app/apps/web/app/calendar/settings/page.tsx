import { getCalendarSettings, getDb } from "@app/db";
import { SampleButton } from "@/components/calendar/controls";
import { CALENDAR_LINKS } from "@/components/calendar/links";
import { zoneList } from "@/components/calendar/load";
import { CalendarSettingsForm } from "@/components/calendar/SettingsForms";
import { Card, PageHeader, SectionNav, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function CalendarSettingsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const { timezone, weekStart, defaultMinutes } = await getCalendarSettings(getDb(), account.id);
  return (
    <>
      <PageHeader title="Calendar settings" eyebrow="Calendar" />
      <SectionNav label="Calendar" links={CALENDAR_LINKS} />
      <Stack gap={5}>
        <Card title="Dates and times"><CalendarSettingsForm initial={{ timezone, weekStart, defaultMinutes }} zones={zoneList(timezone)} /></Card>
        {account.provider === "sandbox" && <Card title="Sample data" description="For sandbox mailboxes: three weeks of events, a booking page and a few bookings. No emails are sent."><SampleButton /></Card>}
      </Stack>
    </>
  );
}
