import { addDays, isRealDay, startOfDay, wallParts } from "@app/core";
import { getCalendarSettings, getDb, listCalendars, listOccurrences, type MailAccount } from "@app/db";

/** What every calendar view starts with: settings, calendars, the date asked for, and the events around it. Server only. */
export async function loadView(account: MailAccount, asked: string | string[] | undefined, span: (day: string, weekStart: number) => { from: string; days: number }) {
  const db = getDb();
  const [settings, calendars] = await Promise.all([getCalendarSettings(db, account.id), listCalendars(db, account.id)]);
  const zone = settings.timezone;
  const today = wallParts(new Date(), zone).day;
  const day = isRealDay(asked) ? asked : today;
  const { from, days } = span(day, settings.weekStart);
  const list = Array.from({ length: days }, (_, i) => addDays(from, i));
  const all = await listOccurrences(db, account.id, { from: startOfDay(from, zone), to: startOfDay(addDays(from, days), zone), zone });
  return { settings, calendars, zone, today, day, days: list, all, empty: calendars.every((calendar) => calendar.events === 0) };
}
/** One query value. */
export const oneParam = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)?.trim() || undefined;
export const zoneList = (current: string) => [...new Set(["UTC", ...Intl.supportedValuesOf("timeZone"), current])].sort();
