/** Dates in the mailbox's own time zone, the same on the server and in the browser. */
export const whenIn = (value: Date | string, timeZone: string, options: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }): string =>
  new Intl.DateTimeFormat("en-GB", { ...options, timeZone }).format(new Date(value));
export const dayIn = (value: Date | string, timeZone: string): string => whenIn(value, timeZone, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
