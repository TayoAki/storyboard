import { REPORT_PERIOD_LABEL, type Spread } from "@app/core";
import {
  answersIn, attachmentReport, busyTimes, categoryReport, companiesReport, compareSpans, contactReport, conversationReport, countRange, inboxDays, peopleReport, replyReport, subscriptionReport, volumePerDay, waitingReport,
} from "@app/db";
import type { ReportContext } from "./context";
import { WEEKDAYS } from "./format";

/** The numbers behind each report, for a spreadsheet: plain values, times in minutes, moments in UTC. A cell is empty where the page says "not enough yet". */
export type ExportTable = { head: string[]; rows: (string | number | null)[][] };

const minutes = (seconds: number | null) => (seconds === null ? null : Math.round(seconds / 6) / 10);
const spread = (value: Spread) => [value.n, minutes(value.median), minutes(value.low), minutes(value.high)];
const spreadHead = (who: string) => [`${who}_answers`, `${who}_median_minutes`, `${who}_middle_half_from_minutes`, `${who}_middle_half_to_minutes`];
type Build = (context: ReportContext, params: URLSearchParams) => Promise<ExportTable | null>;

const replies = (side: "you" | "them"): Build => async ({ db, range, state }) => {
  const working = side === "you" && state.useWorkingHours;
  const report = replyReport(await answersIn(db, range, side, state), range, working);
  return { head: ["week_starting", ...spreadHead(working ? "working_time" : "clock_time")], rows: report.weeks.map((week) => [week.week, ...spread(week.spread)]) };
};
const compare = (by: "week" | "month"): Build => async ({ db, account, state, now }) => ({
  head: ["from", "to", "finished", "all_mail_read", "received", "from_people", "sent", ...spreadHead("yours"), ...spreadHead("theirs")],
  rows: (await compareSpans(db, account.id, state, by, 13, now)).map((span) => [span.from, span.to, span.finished ? "yes" : "no", span.complete ? "yes" : "no", span.received, span.people, span.sent, ...spread(span.yours), ...spread(span.theirs)]),
});
const contact = (by: "person" | "domain"): Build => async ({ db, range, state }, params) => {
  const report = await contactReport(db, range, state, by, params.get("of") ?? "");
  return report && { head: ["week_starting", "received", "sent"], rows: report.weeks.map((week) => [week.week, week.received, week.sent]) };
};

const EXPORTS: Record<string, Build> = {
  overview: async ({ db, range, period }) => { const total = await countRange(db, range); return { head: ["period", "received", "from_people", "newsletters_and_lists", "automatic", "sent", "conversations"], rows: [[REPORT_PERIOD_LABEL[period], total.received, total.people, total.lists, total.automatic, total.sent, total.conversations]] }; },
  volume: async ({ db, range }) => ({ head: ["day", "received", "from_people", "newsletters_and_lists", "automatic", "sent"], rows: (await volumePerDay(db, range)).map((day) => [day.day, day.received, day.people, day.lists, day.automatic, day.sent]) }),
  busy: async ({ db, finished }) => {
    const busy = await busyTimes(db, finished);
    return { head: ["weekday", "hour", "received_per_day", "sent_per_day"], rows: WEEKDAYS.flatMap((name, day) => Array.from({ length: 24 }, (_, hour) => [name, hour, Number(busy.received[day]![hour]!.toFixed(3)), Number(busy.sent[day]![hour]!.toFixed(3))])) };
  },
  replies: replies("you"),
  received: replies("them"),
  waiting: async ({ db, account, now }) => {
    const sides = await Promise.all((["you", "them"] as const).map(async (side) => (await waitingReport(db, account.id, side, now, { limit: 1000 })).list.map((item) => [side === "you" ? "yours" : "theirs", item.person, item.name, item.since.toISOString(), Math.floor((now.getTime() - item.since.getTime()) / 3600_000)])));
    return { head: ["whose_turn", "person", "name", "since_utc", "hours"], rows: sides.flat() };
  },
  people: async ({ db, range, state }) => ({ head: ["person", "name", "received", "sent", "last_utc", ...spreadHead("yours"), ...spreadHead("theirs")], rows: (await peopleReport(db, range, state, 5000)).rows.map((row) => [row.email, row.name, row.received, row.sent, row.last.toISOString(), ...spread(row.yours), ...spread(row.theirs)]) }),
  companies: async ({ db, range, state }) => ({ head: ["company", "people", "received", "sent", "last_utc", ...spreadHead("yours"), ...spreadHead("theirs")], rows: (await companiesReport(db, range, state, 5000)).rows.map((row) => [row.domain, row.people, row.received, row.sent, row.last.toISOString(), ...spread(row.yours), ...spread(row.theirs)]) }),
  person: contact("person"),
  company: contact("domain"),
  conversations: async ({ db, range }) => ({ head: ["emails_in_conversation", "conversations"], rows: (await conversationReport(db, range)).buckets.map((bucket) => [bucket.label, bucket.value]) }),
  categories: async ({ db, range, state }) => ({ head: ["category", "emails", "senders", ...spreadHead("yours")], rows: (await categoryReport(db, range, state)).rows.map((row) => [row.name, row.emails, row.senders, ...spread(row.yours)]) }),
  subscriptions: async ({ db, range, state }) => ({ head: ["sender", "name", "emails", "first_utc", "last_utc"], rows: (await subscriptionReport(db, range, state.completeAll ? new Date(0) : state.completeSince, 5000)).list.map((row) => [row.email, row.name, row.emails, row.first.toISOString(), row.last.toISOString()]) }),
  attachments: async ({ db, range }) => ({ head: ["kind", "files", "bytes"], rows: (await attachmentReport(db, range)).kinds.map((kind) => [kind.kind, kind.files, kind.bytes]) }),
  inbox: async ({ db, account, range }) => ({ head: ["day", "conversations", "unread", "more_than_counted", "sample"], rows: (await inboxDays(db, account.id, range.asked)).map((day) => [day.day, day.conversations, day.unread, day.capped ? "yes" : "no", day.sample ? "yes" : "no"]) }),
  weeks: compare("week"),
  months: compare("month"),
};

/** Null for a report that does not exist, or a person nobody has mail with. */
export async function exportReport(name: string, context: ReportContext, params: URLSearchParams): Promise<ExportTable | null> {
  return Object.hasOwn(EXPORTS, name) ? EXPORTS[name]!(context, params) : null;
}
