import type { Queryable } from "./db";
import { meetingsInReach, type Meeting } from "./meeting-store";

/** Meetings gathered by person and by repeating event. Worked out when the page is read. */

export type PersonSummary = { email: string; name: string; past: number; coming: number; last: Meeting | null; next: Meeting | null };
export function peopleIn(meetings: readonly Meeting[], now = new Date()): PersonSummary[] {
  const people = new Map<string, PersonSummary>();
  // In time order, so the last past one and the first coming one are easy to keep.
  for (const meeting of meetings) {
    const over = meeting.end <= now;
    if (!over && meeting.state === "gone") continue;
    for (const who of meeting.people) {
      const person = people.get(who.email) ?? { email: who.email, name: "", past: 0, coming: 0, last: null, next: null };
      person.name = who.name || person.name;
      if (over) { person.past++; person.last = meeting; }
      else { person.coming++; person.next ??= meeting; }
      people.set(who.email, person);
    }
  }
  return [...people.values()].sort((a, b) => (b.last?.start.getTime() ?? 0) - (a.last?.start.getTime() ?? 0) || (a.next?.start.getTime() ?? Infinity) - (b.next?.start.getTime() ?? Infinity) || a.email.localeCompare(b.email));
}

export type SeriesSummary = { ref: string; title: string; people: Meeting["people"]; past: number; written: number; openActions: number; last: Meeting | null; next: Meeting | null; deleted: boolean };
export function seriesIn(meetings: readonly Meeting[], now = new Date()): SeriesSummary[] {
  const all = new Map<string, SeriesSummary>();
  for (const meeting of meetings) {
    if (!meeting.seriesRef) continue;
    const series = all.get(meeting.seriesRef) ?? { ref: meeting.seriesRef, title: "", people: [], past: 0, written: 0, openActions: 0, last: null, next: null, deleted: true };
    if (meeting.end <= now) { series.past++; series.last = meeting; } else if (meeting.state !== "gone") series.next ??= meeting;
    if (meeting.counts.notes || meeting.counts.decisions || meeting.counts.actions || meeting.counts.agenda) series.written++;
    series.openActions += meeting.counts.openActions;
    if (meeting.event) series.deleted = false;
    // Named after the date that is nearest to now.
    if (meeting.end <= now || !series.title) { series.title = meeting.title; series.people = meeting.people; }
    all.set(meeting.seriesRef, series);
  }
  return [...all.values()].sort((a, b) => (a.next?.start.getTime() ?? Infinity) - (b.next?.start.getTime() ?? Infinity) || a.title.localeCompare(b.title));
}
export async function meetingsWith(db: Queryable, accountId: string, email: string): Promise<Meeting[]> {
  const address = email.trim().toLowerCase();
  return (await meetingsInReach(db, accountId)).filter((meeting) => meeting.people.some((person) => person.email === address));
}
export async function meetingsOfSeries(db: Queryable, accountId: string, seriesRef: string): Promise<Meeting[]> {
  return (await meetingsInReach(db, accountId)).filter((meeting) => meeting.seriesRef === seriesRef);
}
