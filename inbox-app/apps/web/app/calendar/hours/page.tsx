import { dayLabel, wallParts, zoneName } from "@app/core";
import { getCalendarSettings, getDb, listDayHours } from "@app/db";
import Link from "next/link";
import { ConfirmButton } from "@/components/calendar/controls";
import { CALENDAR_LINKS } from "@/components/calendar/links";
import { DayHoursForm, WorkingHoursForm } from "@/components/calendar/SettingsForms";
import { Card, EmptyState, PageHeader, SectionNav, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function HoursPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const settings = await getCalendarSettings(db, account.id);
  const today = wallParts(new Date(), settings.timezone).day;
  const special = await listDayHours(db, account.id, today);
  return (
    <>
      <PageHeader title="Working hours" eyebrow="Calendar" description={<>When people can book you, and where “Find a time” looks. Times are in {zoneName(settings.timezone)}; <Link href="/calendar/settings">change the time zone</Link>.</>} />
      <SectionNav label="Calendar" links={CALENDAR_LINKS} />
      <Stack gap={5}>
        <Card title="Every week"><WorkingHoursForm initial={settings.hours} weekStart={settings.weekStart} /></Card>
        <Card title="Days off and special hours" description="These replace the usual hours on that date.">
          <Stack gap={5}>
            <DayHoursForm today={today} />
            {special.length === 0 ? <EmptyState compact icon="calendar" title="No special dates ahead" /> : (
              <SimpleTable caption="Special dates" columns={[{ header: "Date" }, { header: "Hours" }, { header: "Note" }, { header: "" }]} rows={special.map((one) => ({
                key: one.id, cells: [dayLabel(one.day), one.hours.length ? one.hours.map((range) => `${range.start}–${range.end}`).join(", ") : "Off", one.note, <ConfirmButton key="x" url={`/api/calendar/days/${one.id}`} label="Remove" title={`Go back to the usual hours on ${dayLabel(one.day)}?`} done="Back to the usual hours" />],
              }))} />
            )}
          </Stack>
        </Card>
      </Stack>
    </>
  );
}
