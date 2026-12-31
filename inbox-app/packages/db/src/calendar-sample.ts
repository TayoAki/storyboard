import { addDays, instantAt, wallParts, weekdayOf } from "@app/core";
import { insertBooking } from "./booking-public";
import { getBookingPage, getBookingType, listBookingTypes, saveBookingPage, saveBookingType, suggestHandle } from "./booking-setup";
import { typeSlots } from "./booking-slots";
import { createCalendarEvent, type EventInput } from "./calendar-events";
import { calRefuse, createCalendar, getCalendarSettings, setDayHours, type CalResult } from "./calendar-store";
import type { Db } from "./db";
import { getAccount } from "./repo";

/**
 * "Fill with sample data" for sandbox accounts, so the calendar and booking
 * screens can be seen in use. Made through the same functions as real data.
 * Sample bookings cause no emails.
 */
export async function addCalendarSamples(db: Db, accountId: string, now = new Date()): Promise<CalResult<{ events: number; bookings: number }>> {
  const account = await getAccount(db, accountId);
  if (account?.provider !== "sandbox") return calRefuse("Sample data can only be added to a sandbox mailbox.");
  if ((await db.query("select 1 from calendar_events where mail_account_id = $1 and source = 'sample' limit 1", [accountId])).length) return calRefuse("The sample data is already here.");
  const { timezone } = await getCalendarSettings(db, accountId);
  const today = wallParts(now, timezone).day;
  const monday = addDays(today, -((weekdayOf(today) + 6) % 7));

  const own = async (name: string, color: number, countsBusy: boolean) => { const made = await createCalendar(db, accountId, { name, color, countsBusy }); return made.ok ? made.id : undefined; };
  const team = await own("Team", 4, true);
  const home = await own("Home", 3, true);
  const dates = await own("Dates to remember", 2, false);

  type Sample = { title: string; day: number; from?: string; to?: string; days?: number; calendar?: string; repeat?: string; location?: string; description?: string; people?: string[]; zone?: string; busy?: boolean };
  const samples: Sample[] = [
    { title: "Weekly planning", day: 0, from: "09:30", to: "10:15", repeat: "FREQ=WEEKLY;BYDAY=MO", calendar: team, location: "Room 2", people: ["dana@acme.example", "luis@acme.example"], description: "Look at last week, choose three things for this one." },
    { title: "Stand-up", day: 1, from: "09:00", to: "09:15", repeat: "FREQ=WEEKLY;BYDAY=TU,WE,TH,FR", calendar: team },
    { title: "Quote review: Northwind Bakery", day: 1, from: "11:00", to: "11:45", people: ["orders@northwind.example"], location: "Video call", description: "They asked for a price per branch and a start in spring." },
    { title: "Lunch with Priya", day: 2, from: "13:00", to: "14:00", calendar: home, location: "The Glasshouse" },
    { title: "Write the spring newsletter", day: 2, from: "15:00", to: "17:00" },
    { title: "Design review", day: 3, from: "10:00", to: "11:00", calendar: team, people: ["sam@acme.example"] },
    { title: "Budget check", day: 3, from: "10:30", to: "11:30", location: "Room 1" },
    { title: "Call with the Toronto office", day: 3, from: "10:00", to: "10:30", zone: "America/Toronto", people: ["mei@acme.example"] },
    { title: "Swimming", day: 5, from: "10:00", to: "11:30", repeat: "FREQ=WEEKLY;COUNT=10", calendar: home, location: "Harbour Pool" },
    { title: "Trade fair", day: 8, days: 2, location: "Exhibition centre", description: "Stand 14. Bring the new price list.", calendar: team },
    { title: "Invoices go out", day: 0, days: 1, repeat: "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1", calendar: dates, busy: false },
    { title: "Rosa's birthday", day: 10, days: 1, repeat: "FREQ=YEARLY", calendar: dates, busy: false },
    { title: "Supplier visit: Halden Paper", day: 9, from: "14:00", to: "15:30", people: ["ingrid@halden.example"] },
    { title: "Train to Porto", day: 11, from: "08:20", to: "11:50", calendar: home },
  ];
  let events = 0;
  for (const sample of samples) {
    const day = addDays(monday, sample.day);
    const input: EventInput = {
      calendarId: sample.calendar, title: sample.title, description: sample.description ?? "", location: sample.location ?? "", allDay: sample.days !== undefined, startDay: day, startTime: sample.from ?? "00:00", endDay: addDays(day, (sample.days ?? 1) - 1),
      endTime: sample.to ?? "00:00", timezone: sample.zone ?? timezone, repeat: sample.repeat ?? null, busy: sample.busy ?? true, people: sample.people ?? [],
    };
    if ((await createCalendarEvent(db, accountId, input, "sample")).ok) events++;
  }
  await setDayHours(db, accountId, { days: [addDays(monday, 18)], hours: [], note: "Public holiday" });
  await setDayHours(db, accountId, { days: [addDays(monday, 15)], hours: [{ start: "13:00", end: "18:00" }], note: "Late start" });

  if (!(await getBookingPage(db, accountId))) await saveBookingPage(db, accountId, { handle: await suggestHandle(db, account.email), hostName: account.email.split("@")[0]!, intro: "Choose what suits you and pick a time. Times are shown in your own time zone.", enabled: true, guestEmailCap: 40, tellHost: true });
  if ((await listBookingTypes(db, accountId)).length === 0) {
    const base = { stepMinutes: 30, calendarId: null, hours: null, dailyLimit: null };
    await saveBookingType(db, accountId, { ...base, name: "Intro call", slug: "intro-call", description: "A first conversation about what you need.", location: "We call you on the number you leave in the note", minutes: 30, bufferBefore: 0, bufferAfter: 15, noticeMinutes: 240, horizonDays: 30, dailyLimit: 4 });
    await saveBookingType(db, accountId, { ...base, name: "Project review", slug: "project-review", description: "An hour to go through your project in detail.", location: "Video call", minutes: 60, bufferBefore: 15, bufferAfter: 15, noticeMinutes: 1440, horizonDays: 60 });
    await saveBookingType(db, accountId, { ...base, name: "Quick question", slug: "quick-question", description: "Ten minutes in the afternoon.", location: "By phone", minutes: 10, stepMinutes: 15, bufferBefore: 0, bufferAfter: 0, noticeMinutes: 60, horizonDays: 14, hours: Object.fromEntries([1, 2, 3, 4].map((day) => [day, [{ start: "15:00", end: "17:00" }]])) });
  }
  const guests = [["Alma Reyes", "alma@brightfold.example", "We are twelve people and would like to start in March."], ["Tomasz Zielinski", "tomasz@lakeview.example", ""], ["Grace Okoro", "grace@okoro.example", "Could you show the monthly report?"], ["Henrik Dahl", "henrik@dahl.example", ""], ["Yuki Mori", "yuki@mori.example", "My number is on our website."]] as const;
  let bookings = 0;
  const types = await listBookingTypes(db, accountId);
  for (const [index, [name, email, note]] of guests.entries()) {
    const type = types.length ? await getBookingType(db, accountId, types[index % types.length]!.id) : null;
    if (!type) break;
    const slots = await typeSlots(db, accountId, type, { from: instantAt(addDays(today, 1 + index), "00:00", timezone), to: instantAt(addDays(today, 21), "00:00", timezone), now });
    const start = slots[index % 3] ?? slots[0];
    if (start && (await insertBooking(db, { accountId, type, hostZone: timezone, guest: { name, email, note, zone: index % 2 ? "Europe/Warsaw" : timezone }, start, origin: null, now, source: "sample" })).ok) bookings++;
  }
  return { ok: true, events, bookings };
}
