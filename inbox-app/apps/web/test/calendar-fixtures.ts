import * as calendarEvent from "@/app/api/calendar/events/[id]/route";
import * as calendarEventFile from "@/app/api/calendar/events/[id]/ics/route";
import * as oneCalendar from "@/app/api/calendar/calendars/[id]/route";
import * as calendarFile from "@/app/api/calendar/calendars/[id]/export/route";
import * as calendarDay from "@/app/api/calendar/days/[id]/route";
import * as calendarImport from "@/app/api/calendar/import/[id]/route";
import * as calendarConnection from "@/app/api/calendar/connections/[id]/route";
import * as bookingType from "@/app/api/booking/types/[id]/route";
import * as hostBooking from "@/app/api/booking/bookings/[id]/route";
import * as bookingEmail from "@/app/api/booking/emails/[id]/route";

/** One of everything in the calendar area, for the isolation test. `put` is that test's own row maker. */
export const CALENDAR_EVENT = { title: "Taken over", description: "", location: "", allDay: false, startDay: "2030-01-01", startTime: "09:00", endDay: "2030-01-01", endTime: "10:00", timezone: "UTC", repeat: null, busy: true, people: [] };
export const BOOKING_TYPE = { name: "Taken over", slug: "taken-over", description: "", location: "", minutes: 30, stepMinutes: 30, bufferBefore: 0, bufferAfter: 0, noticeMinutes: 0, horizonDays: 30, dailyLimit: null, hours: null, calendarId: null };

export async function calendarFixtures(put: (table: string, values: Record<string, unknown>) => Promise<string>, accountId: string) {
  const mine = { mail_account_id: accountId };
  const [start, end] = [new Date("2030-02-01T09:00:00Z"), new Date("2030-02-01T10:00:00Z")];
  await put("calendars", { ...mine, name: "Private main", is_default: true });
  const calendar = await put("calendars", { ...mine, name: "Private calendar" });
  const calendarImport = await put("calendar_imports", { ...mine, calendar_id: calendar, file_name: "private.ics" });
  await put("booking_pages", { ...mine, handle: "private-page", host_name: "Private", enabled: true });
  const bookingType = await put("booking_types", { ...mine, slug: "private", name: "Private type", minutes: 30 });
  const booking = await put("bookings", { ...mine, booking_type_id: bookingType, type_name: "Private type", guest_name: "Private guest", guest_email: "guest@supplier.test", guest_timezone: "UTC", starts_at: start, ends_at: end });
  return {
    calendar, calendarImport, bookingType, booking,
    calendarEvent: await put("calendar_events", { ...mine, calendar_id: calendar, uid: "private", title: "Private event", starts_at: start, ends_at: end, timezone: "UTC" }),
    calendarDay: await put("calendar_day_hours", { ...mine, day: "2030-03-01" }),
    calendarConnection: await put("calendar_connections", { ...mine, provider: "sandbox", label: "Private service" }),
    bookingEmail: await put("booking_emails", { ...mine, booking_id: booking, kind: "confirmed", reader: "guest", revision: 0, to_email: "guest@supplier.test", subject: "Private", body: "Private words", status: "failed" }),
  };
}

/** Reads and refusable changes first, deletions last. */
export const CALENDAR_ATTEMPTS: { name: string; module: object; method: string; id: keyof Awaited<ReturnType<typeof calendarFixtures>>; body?: unknown }[] = [
  { name: "calendar event as a file", module: calendarEventFile, method: "GET", id: "calendarEvent" },
  { name: "calendar event change", module: calendarEvent, method: "PUT", id: "calendarEvent", body: CALENDAR_EVENT },
  { name: "calendar as a file", module: calendarFile, method: "GET", id: "calendar" },
  { name: "calendar change", module: oneCalendar, method: "PATCH", id: "calendar", body: { name: "Taken over" } },
  { name: "calendar day off", module: calendarDay, method: "DELETE", id: "calendarDay" },
  { name: "take a calendar import back", module: calendarImport, method: "DELETE", id: "calendarImport" },
  { name: "read an outside calendar", module: calendarConnection, method: "POST", id: "calendarConnection" },
  { name: "remove an outside calendar", module: calendarConnection, method: "DELETE", id: "calendarConnection" },
  { name: "booking type change", module: bookingType, method: "PUT", id: "bookingType", body: BOOKING_TYPE },
  { name: "booking type switch", module: bookingType, method: "PATCH", id: "bookingType", body: { enabled: true } },
  { name: "send a booking email again", module: bookingEmail, method: "POST", id: "bookingEmail" },
  { name: "booking seen", module: hostBooking, method: "POST", id: "booking", body: { action: "seen" } },
  { name: "booking cancel", module: hostBooking, method: "POST", id: "booking", body: { action: "cancel", reason: "Taken over" } },
  { name: "booking type delete", module: bookingType, method: "DELETE", id: "bookingType" },
  { name: "calendar event delete", module: calendarEvent, method: "DELETE", id: "calendarEvent", body: { scope: "all" } },
  { name: "calendar delete", module: oneCalendar, method: "DELETE", id: "calendar" },
];
