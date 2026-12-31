import { allDayLabel, rangeLabel, wallParts } from "@app/core";
import { getCalendarSettings, getDb, getMeeting, type Meeting } from "@app/db";
import { notFound } from "next/navigation";
import { currentAccount } from "@/lib/account";

/** What the meeting pages start with. Server only. */
export type Search = Promise<Record<string, string | string[] | undefined>>;
export { oneParam } from "@/components/calendar/load";

export const whenLabel = (meeting: Pick<Meeting, "startDate" | "endDate" | "start" | "end">, zone: string): string =>
  meeting.startDate && meeting.endDate ? allDayLabel(meeting.startDate, meeting.endDate) : rangeLabel(meeting.start, meeting.end, zone);
export const dayIn = (meeting: Pick<Meeting, "startDate" | "start">, zone: string): string => meeting.startDate ?? wallParts(meeting.start, zone).day;
export const personName = (person: { email: string; name: string }): string => person.name || person.email;
export const pageOf = (value: string | undefined): number => Math.max(1, Math.floor(Number(value)) || 1);
export const isOver = (meeting: Pick<Meeting, "end">): boolean => meeting.end.getTime() <= Date.now();

/** An id from an address; one that cannot be read does not exist. */
export function readId(id: string): string {
  try {
    return decodeURIComponent(id);
  } catch {
    notFound();
  }
}
export async function loadAccount() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const { timezone: zone, weekStart } = await getCalendarSettings(db, account.id);
  return { account, db, zone, weekStart, today: wallParts(new Date(), zone).day };
}
export async function loadMeeting(params: Promise<{ id: string }>) {
  const base = await loadAccount();
  if (!base) return null;
  const meeting = await getMeeting(base.db, base.account.id, readId((await params).id));
  if (!meeting) notFound();
  return { ...base, meeting };
}
