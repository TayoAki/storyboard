import { daysIn, localDay, MIN_REPLIES_ONE, recentSpans, spreadOf, type DaySpan, type Spread } from "@app/core";
import type { Queryable } from "./db";
import { coverSpan, type ReportState } from "./report-range";
import { answersIn } from "./report-replies";

/** Weeks and months side by side. */

export type SpanFigures = DaySpan & {
  /** Over: its figures will not change any more. */
  finished: boolean;
  /** All of its days have been read, and the mailbox existed on all of them. Otherwise the figures are for a part of it. */
  complete: boolean;
  days: number;
  received: number; people: number; sent: number;
  /** Per day, because months differ in length. Counts, so a plain mean is right here. */
  receivedPerDay: number; sentPerDay: number;
  yours: Spread; theirs: Spread;
};

export async function compareSpans(db: Queryable, accountId: string, state: ReportState, by: "week" | "month", count: number, now = new Date()): Promise<SpanFigures[]> {
  const spans = recentSpans(by, count, state.timezone, now);
  const range = coverSpan(accountId, state, { from: spans[0]!.from, to: localDay(now, state.timezone) }, now);
  const rows = await db.query(
    `select to_char(at at time zone $4, 'YYYY-MM-DD') as day, count(*) filter (where not outbound)::int as received, count(*) filter (where not outbound and kind = 'person')::int as people, count(*) filter (where outbound)::int as sent
     from mail_facts where mail_account_id = $1 and at >= $2 and at < $3 and kind <> 'self' group by 1`,
    [accountId, range.start, range.end, state.timezone],
  );
  const [yours, theirs] = await Promise.all([answersIn(db, range, "you", state), answersIn(db, range, "them", state)]);
  return spans.map((span) => {
    const inside = (day: string) => day >= span.from && day <= span.to;
    const days = range.days.filter(inside).length;
    const mine = rows.filter((row) => inside(row.day));
    const sum = (field: "received" | "people" | "sent") => mine.reduce((total, row) => total + row[field], 0);
    const covered = coverSpan(accountId, state, span, now);
    return {
      ...span, complete: covered.missingDays === 0 && (!span.finished || days === daysIn(span).length) && covered.covered !== null && !(covered.stale && covered.asked.to >= localDay(state.caughtUpAt, state.timezone)), days,
      received: sum("received"), people: sum("people"), sent: sum("sent"), receivedPerDay: days ? sum("received") / days : 0, sentPerDay: days ? sum("sent") / days : 0,
      yours: spreadOf(yours.filter((a) => inside(a.day)).map((a) => a.took), MIN_REPLIES_ONE), theirs: spreadOf(theirs.filter((a) => inside(a.day)).map((a) => a.took), MIN_REPLIES_ONE),
    };
  });
}

/** The last two finished spans, when both have been read in full. Null otherwise: a half-read week is not "quieter". */
export function lastTwo(spans: SpanFigures[]): { now: SpanFigures; before: SpanFigures } | null {
  const finished = spans.filter((span) => span.finished);
  const now = finished.at(-1);
  const before = finished.at(-2);
  return now?.complete && before?.complete ? { now, before } : null;
}
