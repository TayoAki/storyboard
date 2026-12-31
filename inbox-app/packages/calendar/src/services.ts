import { instantOfWall, isRealDay, knownZone, startOfDay, zoneFromIcs, dayToUtc } from "@app/core";
import { callJson, type Answer, type Fetch } from "./http";
import { SERVICE_NAME, type OutsideService } from "./oauth";
import { CalendarAccessLost, type CalendarReader, type ListEventsInput, type OutsideCalendar, type OutsideEvent, type OutsideEventPage } from "./provider";

/**
 * Google Calendar (API v3) and Microsoft Graph (v1.0) as readers.
 *
 * STATUS: written from the published reference pages (events.list and
 * calendarList.list; list calendars and list calendarView) and NOT run
 * against either service. Tests stub fetch: they show the requests follow the
 * reference and that parsing matches the documented shapes, nothing more.
 */
const text = (value: unknown) => (typeof value === "string" ? value : "");
const MAX_CALENDARS = 50;

function check(service: OutsideService, { status, json }: Answer): any {
  if (status === 401) throw new CalendarAccessLost(SERVICE_NAME[service]);
  if (status !== 200 || !json || typeof json !== "object") throw new Error(`${SERVICE_NAME[service]} answered with an error (${status}).`);
  return json;
}
const nextDay = (day: string) => new Date(dayToUtc(day) + 86_400_000).toISOString().slice(0, 10);

function allDay(base: Omit<OutsideEvent, "allDay" | "startsAt" | "endsAt" | "startDate" | "endDate">, startDate: string, endDate: string): OutsideEvent | null {
  if (!isRealDay(startDate) || !isRealDay(endDate)) return null;
  const end = endDate > startDate ? endDate : nextDay(startDate);
  return { ...base, allDay: true, startDate, endDate: end, startsAt: startOfDay(startDate, base.timezone), endsAt: startOfDay(end, base.timezone) };
}

const GOOGLE = "https://www.googleapis.com/calendar/v3";
export class GoogleCalendarReader implements CalendarReader {
  constructor(private accessToken: string, private fetcher: Fetch = fetch) {}
  private async get(path: string, query: Record<string, string>): Promise<any> {
    return check("google", await callJson(this.fetcher, `${GOOGLE}${path}?${new URLSearchParams(query)}`, { headers: { authorization: `Bearer ${this.accessToken}` } }));
  }

  async listCalendars(): Promise<OutsideCalendar[]> {
    const json = await this.get("/users/me/calendarList", { maxResults: String(MAX_CALENDARS) });
    return (Array.isArray(json.items) ? json.items : []).filter((item: any) => text(item?.id)).slice(0, MAX_CALENDARS).map((item: any) => ({ id: item.id, name: text(item.summaryOverride) || text(item.summary) || item.id }));
  }

  async listEvents(input: ListEventsInput): Promise<OutsideEventPage> {
    const json = await this.get(`/calendars/${encodeURIComponent(input.calendarId)}/events`, {
      singleEvents: "true", orderBy: "startTime", timeMin: input.from.toISOString(), timeMax: input.to.toISOString(), maxResults: "1000", ...(input.cursor ? { pageToken: input.cursor } : {}),
    });
    const calendarZone = knownZone(json.timeZone) ?? "UTC";
    const events = (Array.isArray(json.items) ? json.items : []).map((item: any): OutsideEvent | null => {
      // Where someone works that day is not an appointment.
      if (!text(item?.id) || item.status === "cancelled" || item.eventType === "workingLocation") return null;
      const base = { id: item.id, title: text(item.summary), description: text(item.description), location: text(item.location), timezone: knownZone(item.start?.timeZone) ?? calendarZone, busy: item.transparency !== "transparent", tentative: item.status === "tentative" };
      if (item.start?.date) return allDay(base, text(item.start.date), text(item.end?.date));
      const startsAt = new Date(text(item.start?.dateTime));
      const endsAt = new Date(text(item.end?.dateTime));
      return Number.isNaN(startsAt.getTime()) || !(endsAt >= startsAt) ? null : { ...base, allDay: false, startsAt, endsAt, startDate: null, endDate: null };
    });
    return { events: events.filter((event: OutsideEvent | null): event is OutsideEvent => event !== null), nextCursor: text(json.nextPageToken) || null };
  }
}

const GRAPH = "https://graph.microsoft.com/v1.0";
export class MicrosoftCalendarReader implements CalendarReader {
  constructor(private accessToken: string, private fetcher: Fetch = fetch) {}
  private async get(address: string): Promise<any> {
    // Times come back in UTC, and descriptions as text instead of HTML.
    return check("microsoft", await callJson(this.fetcher, address, { headers: { authorization: `Bearer ${this.accessToken}`, prefer: 'outlook.timezone="UTC", outlook.body-content-type="text"' } }));
  }

  async listCalendars(): Promise<OutsideCalendar[]> {
    const json = await this.get(`${GRAPH}/me/calendars?$top=${MAX_CALENDARS}`);
    return (Array.isArray(json.value) ? json.value : []).filter((item: any) => text(item?.id)).slice(0, MAX_CALENDARS).map((item: any) => ({ id: item.id, name: text(item.name) || "Calendar" }));
  }

  async listEvents(input: ListEventsInput): Promise<OutsideEventPage> {
    const query = new URLSearchParams({ startDateTime: input.from.toISOString(), endDateTime: input.to.toISOString(), $top: "500", $select: "id,subject,body,location,start,end,isAllDay,isCancelled,showAs,originalStartTimeZone" });
    // The next page's address comes from the service, but only one on the same host and API is followed.
    if (input.cursor && !input.cursor.startsWith(`${GRAPH}/`)) throw new Error("Microsoft calendar sent an unexpected address for its next page.");
    const json = await this.get(input.cursor ?? `${GRAPH}/me/calendars/${encodeURIComponent(input.calendarId)}/calendarView?${query}`);
    const utc = (value: unknown) => {
      const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(text(value));
      return match && isRealDay(match[1]) ? instantOfWall(Date.parse(`${match[0]}Z`), "UTC") : null;
    };
    const events = (Array.isArray(json.value) ? json.value : []).map((item: any): OutsideEvent | null => {
      if (!text(item?.id) || item.isCancelled === true) return null;
      const base = {
        id: item.id, title: text(item.subject), description: text(item.body?.content), location: text(item.location?.displayName), timezone: zoneFromIcs(text(item.originalStartTimeZone)) ?? "UTC",
        busy: item.showAs !== "free" && item.showAs !== "workingElsewhere", tentative: item.showAs === "tentative",
      };
      if (item.isAllDay === true) return allDay(base, text(item.start?.dateTime).slice(0, 10), text(item.end?.dateTime).slice(0, 10));
      const startsAt = utc(item.start?.dateTime);
      const endsAt = utc(item.end?.dateTime);
      return startsAt && endsAt && endsAt >= startsAt ? { ...base, allDay: false, startsAt, endsAt, startDate: null, endDate: null } : null;
    });
    return { events: events.filter((event: OutsideEvent | null): event is OutsideEvent => event !== null), nextCursor: text(json["@odata.nextLink"]) || null };
  }
}
