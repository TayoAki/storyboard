import type { LeadFilter, LeadSort } from "@app/db";
import { one, type Params } from "../people/filter";

/** The leads list's filter in the address bar. */
const STATES = ["open", "won", "lost"] as const;
export const LEAD_SORT_WORDS: Record<LeadSort, string> = { newest: "Newest first", value: "Highest value first", stage: "By stage", quiet: "Longest without contact", due: "Next step first", name: "By name" };
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function leadFilterFromParams(params: Params): { filter: LeadFilter; sort: LeadSort } {
  const state = STATES.find((entry) => entry === one(params.state));
  const sort = one(params.sort);
  const due = one(params.due);
  return {
    filter: { q: one(params.q)?.slice(0, 200), stageId: one(params.stage), source: one(params.source), ownerId: one(params.owner), state, dueBy: due && DAY.test(due) ? due : undefined, lostReasonId: one(params.reason) },
    sort: sort && Object.hasOwn(LEAD_SORT_WORDS, sort) ? (sort as LeadSort) : "newest",
  };
}
export function paramsFromLeadFilter(filter: LeadFilter, extra: { sort?: string; page?: number } = {}): string {
  const entries = { q: filter.q, stage: filter.stageId, source: filter.source, owner: filter.ownerId, state: filter.state, due: filter.dueBy, reason: filter.lostReasonId, sort: extra.sort === "newest" ? undefined : extra.sort, page: extra.page && extra.page > 1 ? String(extra.page) : undefined };
  const query = new URLSearchParams(Object.entries(entries).filter((entry): entry is [string, string] => Boolean(entry[1])));
  return query.size ? `?${query}` : "";
}
