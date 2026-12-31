import { addDays, freeSlots, isRealDay, spreadSlots, startOfDay, wallParts } from "@app/core";
import { calendarBusyTimes, dayHoursByDay, getAccountSettings, getBookingPage, getCalendarSettings, getDb, listDayHours, mailReaderFor } from "@app/db";
import { FindTime, FindTimeFilters } from "@/components/calendar/FindTime";
import { CALENDAR_LINKS } from "@/components/calendar/links";
import { oneParam, zoneList } from "@/components/calendar/load";
import { PageHeader, SectionNav, Stack } from "@/components/ui";
import { appOriginFromEnv } from "@/lib/auth/policy";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Free times of mine, put into a reply or a new email as a draft. /calendar/find-time?thread=<id>&minutes=30&days=7&from=YYYY-MM-DD */
export default async function FindTimePage({ searchParams }: Props) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const params = await searchParams;
  const [settings, page, own] = await Promise.all([getCalendarSettings(db, account.id), getBookingPage(db, account.id), getAccountSettings(db, account.id)]);
  const zone = settings.timezone;
  const now = new Date();
  const today = wallParts(now, zone).day;
  const number = (value: string | undefined, allowed: number[], fallback: number) => (allowed.includes(Number(value)) ? Number(value) : fallback);
  const minutes = number(oneParam(params.minutes), [15, 30, 45, 60, 90, 120, 180], 30);
  const days = number(oneParam(params.days), [3, 7, 14, 28], 7);
  const asked = oneParam(params.from);
  const from = isRealDay(asked) && asked > today ? asked : today;
  const window = { from: startOfDay(from, zone), to: startOfDay(addDays(from, days), zone) };
  const [busy, special] = await Promise.all([calendarBusyTimes(db, account.id, { ...window, zone, withBookings: true }), listDayHours(db, account.id, from)]);
  // At least an hour from now: an offer has to be read first.
  const slots = freeSlots({ hours: settings.hours, exceptions: dayHoursByDay(special), zone, busy, now, ...window, minutes, step: 30, notice: 60 });

  const threadId = oneParam(params.thread) ?? null;
  let threads: { id: string; subject: string; people: string }[] = [];
  let thread: (typeof threads)[number] | null = null;
  const name = (people: { name?: string; email: string }[]) => people.slice(0, 2).map((one) => one.name || one.email).join(", ") || account.email;
  try {
    const reader = mailReaderFor(db, account);
    threads = (await reader.listThreads({ view: "inbox", limit: 25 })).threads.map((one) => ({ id: one.threadId, subject: one.subject, people: name(one.participants) }));
    if (threadId) {
      const found = await reader.getThread(threadId).catch(() => null);
      if (found) thread = { id: threadId, subject: found.subject, people: name(found.messages.filter((message) => !message.isOutbound).map((message) => message.from).slice(-1)) };
    }
  } catch {
    // The mailbox cannot be read right now: a new email still works.
  }
  const origin = appOriginFromEnv();
  return (
    <>
      <PageHeader title="Find a time" eyebrow="Calendar" description="Choose from your free times and put them in an email." />
      <SectionNav label="Calendar" links={CALENDAR_LINKS} />
      <Stack gap={5}>
        <FindTimeFilters minutes={minutes} days={days} from={from} today={today} thread={threadId} />
        <FindTime key={`${minutes}|${days}|${from}`} slots={slots.map((slot) => slot.toISOString())} suggested={spreadSlots(slots, zone, 3, minutes).map((slot) => slot.toISOString())} minutes={minutes} zone={zone} zones={zoneList(zone)} threads={threads} thread={thread}
          bookingLink={page?.enabled && origin ? `${origin}/book/${page.handle}` : null} signOff={own.displayName} />
      </Stack>
    </>
  );
}
