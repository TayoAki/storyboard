import type { PeopleFilter } from "@app/core";

/** The people filter in the address bar, so that a view can be kept, shared and exported. */

export type Params = Record<string, string | string[] | undefined>;
export const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || undefined;

/** Still raw: `cleanPeopleFilter` in core decides what is valid. */
export function filterFromParams(params: Params): Record<string, unknown> {
  const [fieldId, op, ...value] = (one(params.field) ?? "").split("~");
  return {
    q: one(params.q), tags: one(params.tags), companyId: one(params.company), owes: one(params.owes), source: one(params.source), quietDays: one(params.quiet), activeDays: one(params.active), minEmails: one(params.emails), lead: one(params.lead),
    ...(fieldId ? { field: { id: fieldId, op, value: value.join("~") } } : {}),
  };
}

export function paramsFromFilter(filter: PeopleFilter, extra: Record<string, string | undefined> = {}): string {
  const entries: Record<string, string | number | undefined> = {
    q: filter.q, tags: filter.tags?.join(","), company: filter.companyId, owes: filter.owes, source: filter.source, quiet: filter.quietDays, active: filter.activeDays, emails: filter.minEmails, lead: filter.lead,
    field: filter.field ? [filter.field.id, filter.field.op, ...(filter.field.value ? [filter.field.value] : [])].join("~") : undefined, ...extra,
  };
  const query = new URLSearchParams(Object.entries(entries).filter((entry): entry is [string, string | number] => entry[1] !== undefined && entry[1] !== "").map(([key, value]) => [key, String(value)]));
  return query.size ? `?${query}` : "";
}

export const OWES_CHOICES = [{ value: "", label: "Anyone" }, { value: "you", label: "They wait for me" }, { value: "them", label: "I wait for them" }];
export const LEAD_CHOICES = [{ value: "", label: "With or without a lead" }, { value: "open", label: "Has an open lead" }, { value: "none", label: "No lead yet" }];
export const TOUCH_CHOICES = [
  { value: "", label: "Any time" }, { value: "a7", label: "In the last 7 days" }, { value: "a30", label: "In the last 30 days" }, { value: "q30", label: "Not for 30 days" }, { value: "q90", label: "Not for 90 days" }, { value: "q180", label: "Not for 180 days" },
];
export const touchOf = (filter: PeopleFilter) => (filter.activeDays ? `a${filter.activeDays}` : filter.quietDays ? `q${filter.quietDays}` : "");
export const withTouch = (filter: PeopleFilter, value: string): PeopleFilter => ({ ...filter, activeDays: value[0] === "a" ? Number(value.slice(1)) : undefined, quietDays: value[0] === "q" ? Number(value.slice(1)) : undefined });
