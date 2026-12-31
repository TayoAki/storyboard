import { getBookingPage, getCalendarSettings, getDb, listCalendars, type BookingTypeInput } from "@app/db";
import { headers } from "next/headers";
import { BookingTypeForm } from "@/components/booking/HostForms";
import { publicOrigin } from "@/components/booking/origin";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

const START: BookingTypeInput = { name: "", slug: "", description: "", location: "", minutes: 30, stepMinutes: 30, bufferBefore: 0, bufferAfter: 0, noticeMinutes: 240, horizonDays: 30, dailyLimit: null, hours: null, calendarId: null };

export default async function NewBookingTypePage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [page, settings, calendars] = await Promise.all([getBookingPage(db, account.id), getCalendarSettings(db, account.id), listCalendars(db, account.id)]);
  return (
    <>
      <PageHeader eyebrow="Booking" title="New booking type" />
      <BookingTypeForm initial={START} address={`${publicOrigin(await headers())}/book/${page?.handle ?? "your-page"}`} calendars={calendars.filter((one) => !one.readOnly).map(({ id, name }) => ({ id, name }))} hours={settings.hours} weekStart={settings.weekStart} />
    </>
  );
}
