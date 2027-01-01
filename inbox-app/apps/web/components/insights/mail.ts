import { monthStart, weekStart } from "@app/core";
import type { MailDay } from "@app/db";
import { shortDay } from "./format";

/** How far back the page looks. The value is its `?days=`. */
export const MAIL_PERIODS = [
  { value: "7", label: "Last week" },
  { value: "30", label: "Last month" },
  { value: "90", label: "Last 3 months" },
  { value: "365", label: "Last year" },
  { value: "all", label: "All time" },
] as const;
export const GROUPINGS = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "year", label: "Year" },
] as const;
export type MailPeriod = (typeof MAIL_PERIODS)[number]["value"];
export type Grouping = (typeof GROUPINGS)[number]["value"];

/** More columns than this cannot be told apart. */
const MOST_COLUMNS = 120;
/** "All time" stops here. */
export const MOST_DAYS = 3650;

export const mailPeriod = (value: unknown): MailPeriod => MAIL_PERIODS.find((item) => item.value === value)?.value ?? "30";
/** The grouping that was asked for, or the finest one that stays readable. */
export function grouping(value: unknown, days: number): Grouping {
  const asked = GROUPINGS.find((item) => item.value === value)?.value ?? (days <= 31 ? "day" : days <= 200 ? "week" : "month");
  return asked === "day" && days > MOST_COLUMNS ? "week" : asked === "week" && days > MOST_COLUMNS * 7 ? "month" : asked;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const KEY: Record<Grouping, (day: string) => string> = { day: (day) => day, week: weekStart, month: monthStart, year: (day) => day.slice(0, 4) };
const LABEL: Record<Grouping, (key: string) => string> = { day: shortDay, week: shortDay, month: (key) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`, year: (key) => key };

export type MailBin = Omit<MailDay, "day"> & { label: string };

/** Days added up into columns, oldest first. */
export function binned(days: MailDay[], by: Grouping): MailBin[] {
  const bins = new Map<string, MailBin>();
  for (const day of days) {
    const key = KEY[by](day.day);
    const bin = bins.get(key) ?? { label: LABEL[by](key), received: 0, read: 0, archived: 0, sent: 0 };
    for (const field of ["received", "read", "archived", "sent"] as const) bin[field] += day[field];
    bins.set(key, bin);
  }
  return [...bins.values()];
}

/** A change in response time in words: "12% faster". */
export function speedChange(now: number, before: number): string {
  const percent = before > 0 ? Math.round(((now - before) / before) * 100) : 0;
  return percent === 0 ? "No change" : `${Math.abs(percent)}% ${percent < 0 ? "faster" : "slower"}`;
}
