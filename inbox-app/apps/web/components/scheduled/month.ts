// The arithmetic of a month calendar. Days are "YYYY-MM-DD" and months "YYYY-MM"; weeks start on Monday.
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isMonth = (value: string | undefined): value is string => !!value && MONTH.test(value);
const utc = (day: string) => new Date(`${day}T00:00:00Z`);
const text = (date: Date) => date.toISOString().slice(0, 10);

export const addDays = (day: string, count: number) => text(new Date(utc(day).getTime() + count * 86_400_000));
export function addMonths(month: string, count: number): string {
  const [year, number] = month.split("-").map(Number) as [number, number];
  return text(new Date(Date.UTC(year, number - 1 + count, 1))).slice(0, 7);
}
/** The same date in another month, or that month's last day when it is shorter. */
export function sameDayIn(day: string, month: string): string {
  const last = addDays(`${addMonths(month, 1)}-01`, -1);
  const wanted = `${month}-${day.slice(8)}`;
  return wanted > last ? last : wanted;
}
/** Monday of a day's week. */
export const weekStart = (day: string) => addDays(day, -((utc(day).getUTCDay() + 6) % 7));

/** The weeks that cover a month, Monday first, with the neighbouring months' days that fill them. */
export function monthWeeks(month: string): string[][] {
  const weeks: string[][] = [];
  const end = `${addMonths(month, 1)}-01`;
  for (let start = weekStart(`${month}-01`); start < end; start = addDays(start, 7)) weeks.push(Array.from({ length: 7 }, (_, index) => addDays(start, index)));
  return weeks;
}

/** Where a key moves the focused day, or null when the key does nothing here. */
export function moveDay(day: string, key: string): string | null {
  switch (key) {
    case "ArrowLeft": return addDays(day, -1);
    case "ArrowRight": return addDays(day, 1);
    case "ArrowUp": return addDays(day, -7);
    case "ArrowDown": return addDays(day, 7);
    case "Home": return weekStart(day);
    case "End": return addDays(weekStart(day), 6);
    case "PageUp": return sameDayIn(day, addMonths(day.slice(0, 7), -1));
    case "PageDown": return sameDayIn(day, addMonths(day.slice(0, 7), 1));
    default: return null;
  }
}

export const monthName = (month: string) => new Intl.DateTimeFormat("en", { timeZone: "UTC", month: "long", year: "numeric" }).format(utc(`${month}-01`));
export const longDay = (day: string) => new Intl.DateTimeFormat("en", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(utc(day));
