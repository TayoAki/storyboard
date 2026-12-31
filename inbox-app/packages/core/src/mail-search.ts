import { addDays, zonedTimeToUtc } from "./digest";

/**
 * What a person fills in to search their mail: the search page, a saved
 * search and an inbox tab all hold these fields. Dates are days in the
 * account's time zone; turning them into moments happens when the search runs.
 */
export const SEARCH_VIEWS = ["all", "inbox", "archived", "sent", "drafts", "starred"] as const;
export type SearchView = (typeof SEARCH_VIEWS)[number];
export type SearchFields = {
  view?: SearchView;
  /** Words anywhere in the email. */
  q?: string;
  /** Parts of a sender's name or address; one is enough. */
  from?: string[];
  to?: string[];
  subject?: string;
  label?: string;
  /** "YYYY-MM-DD", this day included. */
  after?: string;
  /** "YYYY-MM-DD", this day included. */
  before?: string;
  files?: true;
  /** At least this many megabytes. */
  minMb?: number;
  unread?: true;
  starred?: true;
};
export type SearchProblem = { field: keyof SearchFields; message: string };

const LIMIT = { text: 200, entries: 20, entry: 254, minMb: 100 } as const;
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value) && value >= "1970-01-01" && value <= "2200-01-01";
const text = (value: unknown) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim() : "");
const entries = (value: unknown) => [...new Set((Array.isArray(value) ? value : text(value).split(",")).map(text).filter(Boolean).map((entry) => entry.toLowerCase()))];
const yes = (value: unknown) => value === true || value === "1" || value === "true" || value === "on";

/** Reads fields from a form, a saved row or a web address. What cannot be used is reported, never guessed at. */
export function readSearch(raw: Record<string, unknown> | null | undefined): { fields: SearchFields; problems: SearchProblem[] } {
  const input = raw ?? {};
  const fields: SearchFields = {};
  const problems: SearchProblem[] = [];
  const bad = (field: keyof SearchFields, message: string) => void problems.push({ field, message });
  const view = text(input.view);
  if (view) (SEARCH_VIEWS as readonly string[]).includes(view) ? (fields.view = view as SearchView) : bad("view", "Choose where to look.");
  for (const name of ["q", "subject", "label"] as const) {
    const value = text(input[name]);
    if (value.length > LIMIT.text) bad(name, `Use at most ${LIMIT.text} characters.`);
    else if (value) fields[name] = value;
  }
  for (const name of ["from", "to"] as const) {
    const list = entries(input[name]);
    if (list.length > LIMIT.entries) bad(name, `Use at most ${LIMIT.entries} names or addresses.`);
    else if (list.some((entry) => entry.length > LIMIT.entry)) bad(name, "One of these is too long.");
    else if (list.length > 0) fields[name] = list;
  }
  for (const name of ["after", "before"] as const) {
    const value = text(input[name]);
    if (value) isDay(value) ? (fields[name] = value) : bad(name, "Choose a day.");
  }
  if (fields.after && fields.before && fields.after > fields.before) bad("before", "The last day is before the first.");
  const size = input.minMb === undefined || input.minMb === null || input.minMb === "" ? null : Number(input.minMb);
  if (size !== null) Number.isFinite(size) && size > 0 && size <= LIMIT.minMb ? (fields.minMb = Math.round(size * 10) / 10 || 0.1) : bad("minMb", `Choose a size from 0.1 to ${LIMIT.minMb} MB.`);
  for (const name of ["files", "unread", "starred"] as const) if (yes(input[name])) fields[name] = true;
  return { fields, problems };
}

/** True when nothing narrows the search down (the view alone does not count). */
export const isBlankSearch = (fields: SearchFields) => Object.keys(fields).every((name) => name === "view");

/** For a web address. Only what is set. */
export function searchParams(fields: SearchFields): URLSearchParams {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(fields)) if (value !== undefined) params.set(name, value === true ? "1" : Array.isArray(value) ? value.join(",") : String(value));
  return params;
}

export type SearchQuery = {
  view: SearchView; label?: string; query?: string;
  filter: { from?: string[]; to?: string[]; subject?: string; after?: Date; before?: Date; hasAttachment?: true; minSize?: number; unread?: true; starred?: true };
};
/** What to ask the mailbox for. */
export function searchQuery(fields: SearchFields, timezone: string): SearchQuery {
  return {
    view: fields.view ?? "all", label: fields.label, query: fields.q,
    filter: {
      ...(fields.from ? { from: fields.from } : {}), ...(fields.to ? { to: fields.to } : {}), ...(fields.subject ? { subject: fields.subject } : {}),
      ...(fields.after ? { after: zonedTimeToUtc(fields.after, "00:00", timezone) } : {}),
      ...(fields.before ? { before: zonedTimeToUtc(addDays(fields.before, 1), "00:00", timezone) } : {}),
      ...(fields.files ? { hasAttachment: true as const } : {}), ...(fields.minMb ? { minSize: Math.round(fields.minMb * 1024 * 1024) } : {}),
      ...(fields.unread ? { unread: true as const } : {}), ...(fields.starred ? { starred: true as const } : {}),
    },
  };
}

const day = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const VIEW_WORDS: Record<SearchView, string> = { all: "all mail", inbox: "the inbox", archived: "archived mail", sent: "sent mail", drafts: "drafts", starred: "starred mail" };
/** "In the inbox: from dana or acme.test, with files, larger than 2 MB". */
export function describeSearch(fields: SearchFields): string {
  const parts = [
    fields.q && `“${fields.q}”`, fields.from && `from ${fields.from.join(" or ")}`, fields.to && `to ${fields.to.join(" or ")}`, fields.subject && `“${fields.subject}” in the subject`,
    fields.label && `labelled “${fields.label}”`, fields.after && `since ${day(fields.after)}`, fields.before && `up to ${day(fields.before)}`, fields.files && "with files", fields.minMb && `${fields.minMb} MB or more`,
    fields.unread && "unread", fields.starred && "starred",
  ].filter(Boolean);
  return `In ${VIEW_WORDS[fields.view ?? "all"]}: ${parts.length > 0 ? parts.join(", ") : "everything"}`;
}
