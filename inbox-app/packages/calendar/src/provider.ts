/**
 * The only way the app reaches an outside calendar. It is read-only on
 * purpose: there is no method that could change someone's calendar, invite
 * anyone or answer an invitation. Events and bookings made in this app live
 * in the app's own calendars.
 */
export type OutsideCalendar = { id: string; name: string };

/** One event, already spread out: a series arrives as its separate dates. */
export type OutsideEvent = {
  /** Unique within its calendar, and stays the same when the event is changed. */
  id: string;
  title: string;
  description: string;
  location: string;
  allDay: boolean;
  startsAt: Date;
  endsAt: Date;
  /** All-day only: the first date and the date after the last one. */
  startDate: string | null;
  endDate: string | null;
  timezone: string;
  busy: boolean;
  tentative: boolean;
};

export type ListEventsInput = {
  calendarId: string;
  from: Date;
  to: Date;
  /** `nextCursor` of the page before. */
  cursor?: string;
};
export type OutsideEventPage = { events: OutsideEvent[]; nextCursor: string | null };

export interface CalendarReader {
  listCalendars(): Promise<OutsideCalendar[]>;
  /** Events that touch [from, to), a page at a time. */
  listEvents(input: ListEventsInput): Promise<OutsideEventPage>;
}

/** The person has to connect again: the service no longer accepts the key. */
export class CalendarAccessLost extends Error {
  constructor(service: string) {
    super(`${service} no longer accepts this connection. Remove it and connect again.`);
    this.name = "CalendarAccessLost";
  }
}

/** Every page of a calendar between two moments. Stops with an error past `max`, so a copy is never silently cut short. */
export async function readAllEvents(reader: CalendarReader, input: Omit<ListEventsInput, "cursor">, max = 5000): Promise<OutsideEvent[]> {
  const all = new Map<string, OutsideEvent>();
  let cursor: string | undefined;
  for (let page = 0; page < 100; page++) {
    const result = await reader.listEvents({ ...input, cursor });
    for (const event of result.events) all.set(event.id, event);
    if (all.size > max) throw new Error(`This calendar has more than ${max} events in the next months, which is more than the app copies.`);
    if (!result.nextCursor) return [...all.values()];
    cursor = result.nextCursor;
  }
  throw new Error("The calendar service kept sending more pages than expected.");
}
