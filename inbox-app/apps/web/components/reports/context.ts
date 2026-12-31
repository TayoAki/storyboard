import { isReportPeriod, type ReportPeriod } from "@app/core";
import { getDb, getReportState, latestHistoryPass, periodRange, type Db, type MailAccount, type ReportPass, type ReportRange, type ReportState } from "@app/db";
import { currentAccount } from "@/lib/account";

export type Search = Promise<Record<string, string | string[] | undefined>>;
export type ReportContext = {
  db: Db; account: MailAccount; state: ReportState; period: ReportPeriod; now: Date;
  /** The period cut to the days whose mail has been read. */
  range: ReportRange;
  /** The same without today, for figures per day. */
  finished: ReportRange;
  pass: ReportPass | null;
};

export const DEFAULT_PERIOD: ReportPeriod = "last_30";
export const periodFrom = (value: unknown): ReportPeriod => (isReportPeriod(value) ? value : DEFAULT_PERIOD);

/** What every report page starts from. Null when signed out or without a mailbox; `state` is missing while reports are off. */
export async function openReport(search?: Search): Promise<ReportContext | { off: true; account: MailAccount } | null> {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const state = await getReportState(db, account.id);
  if (!state) return { off: true, account };
  const now = new Date();
  const period = periodFrom((await search)?.period);
  return {
    db, account, state, period, now, range: periodRange(account.id, state, period, now), finished: periodRange(account.id, state, period, now, { finishedDaysOnly: true }),
    pass: await latestHistoryPass(db, account.id),
  };
}
