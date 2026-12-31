// Shared by the server page, the API routes and the client list. No "use client": plain functions only.
import type { ActivityFilters } from "@app/db";

export const STATUS_OPTIONS = [
  { value: "applied", label: "Done" },
  { value: "awaiting_approval", label: "Needs approval" },
  { value: "scheduled", label: "Scheduled" },
  { value: "planned", label: "In progress" },
  { value: "failed", label: "Failed" },
  { value: "no_match", label: "No rule matched" },
  { value: "skipped", label: "Skipped" },
];

export const SOURCE_OPTIONS = [
  { value: "static", label: "Fixed condition" },
  { value: "pattern", label: "Learned pattern" },
  { value: "thread", label: "Same conversation" },
  { value: "model", label: "AI" },
];

const DAY = /^\d{4}-\d{2}-\d{2}$/;
type Params = Record<string, string | string[] | undefined> | URLSearchParams;

function read(params: Params, key: string): string | undefined {
  const value = params instanceof URLSearchParams ? params.get(key) : params[key];
  const text = Array.isArray(value) ? value[0] : value;
  return text ? text.slice(0, 200) : undefined;
}

/** Reads the filters from a URL, dropping anything that is not a known value. */
export function parseFilters(params: Params): ActivityFilters {
  const filters: ActivityFilters = {};
  const status = read(params, "status");
  if (status && STATUS_OPTIONS.some((option) => option.value === status)) filters.status = status;
  const source = read(params, "source");
  if (source && SOURCE_OPTIONS.some((option) => option.value === source)) filters.source = source;
  const rule = read(params, "rule");
  if (rule) filters.rule = rule;
  const from = read(params, "from");
  if (from && DAY.test(from)) filters.from = from;
  const to = read(params, "to");
  if (to && DAY.test(to)) filters.to = to;
  const tz = read(params, "tz");
  if (tz && (filters.from || filters.to)) filters.tz = tz;
  if (read(params, "undoable") === "1") filters.undoable = true;
  const q = read(params, "q")?.trim();
  if (q) filters.q = q;
  return filters;
}

/** The query string for a set of filters ("" when there are none). */
export function filtersToQuery(filters: ActivityFilters): string {
  const query = new URLSearchParams();
  if (filters.q) query.set("q", filters.q);
  if (filters.status) query.set("status", filters.status);
  if (filters.rule) query.set("rule", filters.rule);
  if (filters.source) query.set("source", filters.source);
  if (filters.from) query.set("from", filters.from);
  if (filters.to) query.set("to", filters.to);
  if ((filters.from || filters.to) && filters.tz) query.set("tz", filters.tz);
  if (filters.undoable) query.set("undoable", "1");
  return query.toString();
}

export const hasFilters = (filters: ActivityFilters) => filtersToQuery({ ...filters, tz: undefined }) !== "";
