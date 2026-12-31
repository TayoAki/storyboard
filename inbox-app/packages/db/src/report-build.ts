import {
  formatBytes, formatDay, formatDuration, MIN_BUSY_EMAILS, MIN_REPLIES, notEnough, REPORT_PERIOD_LABEL, REPORT_SECTION_LABEL, REPORT_SECTIONS, spanText,
  type BuiltReport, type ReportBlock, type ReportPeriod, type ReportSectionId, type Spread,
} from "@app/core";
import type { Queryable } from "./db";
import { describeGoal, goalProgress, listGoals } from "./report-goals";
import { companiesReport, peopleReport } from "./report-people";
import { countRange, periodRange, type RangeCount, type ReportRange, type ReportState } from "./report-range";
import { answersIn, replyReport, waitingReport } from "./report-replies";
import { attachmentReport, binVolume, busyTimes, inboxDays, subscriptionReport, volumePerDay } from "./report-volume";

/** A saved report as blocks of plain figures. The screen, the printed page and the email are all drawn from the same blocks. */

const number = new Intl.NumberFormat("en");
export const reportNumber = (value: number) => number.format(Math.round(value));
const plural = (n: number, one: string, many = `${one}s`) => `${reportNumber(n)} ${n === 1 ? one : many}`;
export const WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const hourText = (hour: number) => `${String(hour).padStart(2, "0")}:00 to ${String((hour + 1) % 24).padStart(2, "0")}:00`;

/** What a set of figures rests on, in one or more sentences. Goes under every figure. */
export function coverageLines(range: ReportRange, count?: Pick<RangeCount, "received" | "sent">, gaps = 0): string[] {
  if (!range.covered) return ["None of this period has been read yet."];
  const lines = [`Covers ${spanText(range.covered)}${count ? `: ${plural(count.received, "email")} received, ${reportNumber(count.sent)} sent` : ""}.`];
  if (range.missingDays > 0) lines.push(`${plural(range.missingDays, "day")} of the period ${range.missingDays === 1 ? "is" : "are"} missing, because that mail has not been read.`);
  if (range.stale) lines.push("The regular check for new mail is overdue, so the newest mail may be missing.");
  if (gaps > 0) lines.push(`${plural(gaps, "conversation")} could not be opened and ${gaps === 1 ? "is" : "are"} not included.`);
  return lines;
}

function spreadLines(spread: Spread, working: boolean): ReportBlock["lines"] {
  if (!spread.enough) return [{ label: "Median", value: notEnough(spread.n, MIN_REPLIES) }];
  return [
    { label: working ? "Median (working time)" : "Median", value: formatDuration(spread.median!, working) },
    { label: "Middle half", value: `${formatDuration(spread.low!, working)} to ${formatDuration(spread.high!, working)}` },
    { label: "Nine in ten within", value: formatDuration(spread.most!, working) },
    { label: "Answers measured", value: reportNumber(spread.n) },
  ];
}

const block = (id: ReportSectionId, rest: Omit<ReportBlock, "id" | "title">): ReportBlock => ({ id, title: REPORT_SECTION_LABEL[id], ...rest });
const named = (name: string | null, email: string) => (name ? `${name} (${email})` : email);

type Input = { db: Queryable; accountId: string; state: ReportState; range: ReportRange; finished: ReportRange; now: Date };
const BUILD: Record<ReportSectionId, (input: Input) => Promise<ReportBlock>> = {
  async volume({ db, range }) {
    const days = await volumePerDay(db, range);
    const { by, bins } = binVolume(days);
    const sum = (field: "received" | "sent" | "people" | "lists" | "automatic") => days.reduce((total, day) => total + day[field], 0);
    return block("volume", {
      lines: [
        { label: "Received", value: reportNumber(sum("received")) }, { label: "From people", value: reportNumber(sum("people")) }, { label: "Newsletters and lists", value: reportNumber(sum("lists")) },
        { label: "Automatic", value: reportNumber(sum("automatic")) }, { label: "Sent", value: reportNumber(sum("sent")) },
      ],
      chart: { label: `Emails received per ${by}`, data: bins.map((bin) => ({ label: formatDay(bin.from).slice(4, -5), value: bin.received })) },
    });
  },
  async busy({ db, finished }) {
    const busy = await busyTimes(db, finished);
    return block("busy", {
      lines: [
        ...(busy.busiestDay !== null ? [{ label: "Busiest day", value: `${WEEKDAY_NAMES[busy.busiestDay]}, ${busy.byDay[busy.busiestDay]!.receivedPerDay.toFixed(1)} emails received on such a day` }] : []),
        ...(busy.busiestHour !== null ? [{ label: "Busiest hour", value: hourText(busy.busiestHour) }] : []),
      ],
      ...(busy.enough ? (busy.busiestDay === null && busy.busiestHour === null ? { note: "No day or hour is ahead of the others." } : {}) : { note: `Not enough yet: ${plural(busy.total.received, "email")} over ${plural(finished.days.length, "finished day")}. A busiest time needs ${MIN_BUSY_EMAILS} emails over two weeks.` }),
    });
  },
  async replies({ db, range, state }) {
    const report = replyReport(await answersIn(db, range, "you", state), range, state.useWorkingHours);
    return block("replies", { lines: spreadLines(report.spread, report.working), ...(report.spread.enough ? { chart: { label: "Your answers by response time", data: report.buckets } } : {}) });
  },
  async received({ db, range, state }) {
    const report = replyReport(await answersIn(db, range, "them", state), range, false);
    return block("received", { lines: spreadLines(report.spread, false) });
  },
  async waiting({ db, accountId, now }) {
    const [you, them] = await Promise.all([waitingReport(db, accountId, "you", now, { limit: 5 }), waitingReport(db, accountId, "them", now, { limit: 5 })]);
    const age = (since: Date) => formatDuration((now.getTime() - since.getTime()) / 1000);
    return block("waiting", {
      lines: [{ label: "Waiting for you", value: plural(you.total, "conversation") }, { label: "Waiting for others", value: plural(them.total, "conversation") }],
      table: { head: ["Conversation with", "Whose turn", "For"], rows: [...you.list.map((item) => [named(item.name, item.person), "yours", age(item.since)]), ...them.list.map((item) => [named(item.name, item.person), "theirs", age(item.since)])] },
      note: "As it stands now, not at the end of the period. Some of these may not need an answer.",
    });
  },
  async people({ db, range, state }) {
    const { rows, total } = await peopleReport(db, range, state, 10);
    return block("people", { lines: [{ label: "People", value: reportNumber(total) }], table: { head: ["Person", "Received", "Sent", "Your median response"], rows: rows.map((row) => [named(row.name, row.email), reportNumber(row.received), reportNumber(row.sent), row.yours.enough ? formatDuration(row.yours.median!, state.useWorkingHours) : "not enough yet"]) } });
  },
  async companies({ db, range, state }) {
    const { rows, total } = await companiesReport(db, range, state, 10);
    return block("companies", { lines: [{ label: "Companies", value: reportNumber(total) }], table: { head: ["Company", "Received", "Sent", "People"], rows: rows.map((row) => [row.domain, reportNumber(row.received), reportNumber(row.sent), reportNumber(row.people)]) } });
  },
  async subscriptions({ db, range, state }) {
    const report = await subscriptionReport(db, range, state.completeAll ? new Date(0) : state.completeSince, 10);
    return block("subscriptions", {
      lines: [{ label: "Senders", value: reportNumber(report.senders) }, { label: "Emails", value: `${reportNumber(report.emails)} of ${reportNumber(report.received)} received` }],
      table: { head: ["Sender", "Emails"], rows: report.list.map((row) => [named(row.name, row.email), reportNumber(row.emails)]) },
    });
  },
  async attachments({ db, range }) {
    const report = await attachmentReport(db, range);
    return block("attachments", {
      lines: [{ label: "Received", value: `${plural(report.received.files, "file")}, ${formatBytes(report.received.bytes)}` }, { label: "Sent", value: `${plural(report.sent.files, "file")}, ${formatBytes(report.sent.bytes)}` }],
      ...(report.unknown > 0 ? { note: `For ${plural(report.unknown, "email")} the mail service did not say whether there were files.` } : {}),
    });
  },
  async inbox({ db, accountId, range }) {
    const days = await inboxDays(db, accountId, range.asked);
    const first = days[0];
    const last = days.at(-1);
    if (!first || !last) return block("inbox", { lines: [], note: "Not measured in this period." });
    const size = (day: typeof last) => `${day.capped ? "more than " : ""}${plural(day.conversations, "conversation")} (${formatDay(day.day)})`;
    return block("inbox", { lines: first.day === last.day ? [{ label: "Measured once", value: size(last) }] : [{ label: "First measured", value: size(first) }, { label: "Last measured", value: size(last) }] });
  },
  async goals({ db, accountId, state, now }) {
    const goals = await listGoals(db, accountId);
    if (goals.length === 0) return block("goals", { lines: [], note: "You have not set a goal." });
    const progress = await Promise.all(goals.map((goal) => goalProgress(db, accountId, state, goal, now, 2)));
    return block("goals", {
      lines: progress.map(({ goal, weeks }) => {
        const last = weeks[0]!;
        const unit = goal.kind === "reply_within" ? "answers" : "days";
        return { label: `${goal.name} (last week)`, value: last.reached === null ? `Not enough yet: ${last.judged} ${unit}` : `${last.reached ? "Reached" : "Missed"}: ${last.met} of ${last.judged} ${unit}. ${describeGoal(goal)}.` };
      }),
    });
  },
};

export async function buildReport(db: Queryable, accountId: string, state: ReportState, input: { name: string; period: ReportPeriod; sections: ReportSectionId[] }, now = new Date()): Promise<BuiltReport> {
  const range = periodRange(accountId, state, input.period, now);
  const finished = periodRange(accountId, state, input.period, now, { finishedDaysOnly: true });
  const count = await countRange(db, range);
  const blocks: ReportBlock[] = [];
  for (const id of REPORT_SECTIONS) if (input.sections.includes(id)) blocks.push(await BUILD[id]({ db, accountId, state, range, finished, now }));
  return { name: input.name, period: `${REPORT_PERIOD_LABEL[input.period]}, ${spanText(range.asked)}`, coverage: coverageLines(range, count, state.gaps), empty: !range.covered, blocks };
}
