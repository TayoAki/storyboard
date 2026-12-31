import type { CalendarReader, ListEventsInput, OutsideCalendar, OutsideEventPage } from "./provider";

/** Where the sandbox's outside calendar keeps its events (Postgres in the app, a list in tests). */
export type SandboxCalendarStore = {
  events(from: Date, to: Date): Promise<{ id: string; title: string; location: string; starts_at: Date; ends_at: Date }[]>;
};
const PAGE = 100;

/** A working calendar service for sandbox accounts: the same interface, with its own data and paging. */
export class SandboxCalendarReader implements CalendarReader {
  constructor(private store: SandboxCalendarStore) {}
  async listCalendars(): Promise<OutsideCalendar[]> {
    return [{ id: "sandbox-private", name: "Private (test service)" }];
  }
  async listEvents(input: ListEventsInput): Promise<OutsideEventPage> {
    if (input.calendarId !== "sandbox-private") throw new Error("That calendar does not exist.");
    const offset = Number(input.cursor ?? 0);
    if (!Number.isInteger(offset) || offset < 0) throw new Error("Invalid cursor");
    const rows = await this.store.events(input.from, input.to);
    const events = rows.slice(offset, offset + PAGE).map((row) => ({
      id: row.id, title: row.title, description: "", location: row.location, allDay: false, startsAt: row.starts_at, endsAt: row.ends_at, startDate: null, endDate: null, timezone: "UTC", busy: true, tentative: false,
    }));
    return { events, nextCursor: rows.length > offset + PAGE ? String(offset + PAGE) : null };
  }
}
