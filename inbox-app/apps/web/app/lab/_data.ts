import { getDb, getLabRun, labBackfillState, labRuleTotals, listLabResults, listLabRuns } from "@app/db";
import type { RunDetail, RunSummary } from "@/components/lab/types";

/** Dates become ISO strings, so a server-rendered page and a polled API response have the same shape. */
const plain = <T,>(value: unknown): T => JSON.parse(JSON.stringify(value)) as T;

export async function loadRunDetail(accountId: string, id: string): Promise<RunDetail | null> {
  const db = getDb();
  const run = await getLabRun(db, accountId, id);
  if (!run) return null;
  const [results, ruleTotals, backfill] = await Promise.all([listLabResults(db, run.id), labRuleTotals(db, run.id), labBackfillState(db, accountId, run)]);
  return plain<RunDetail>({ run, results, ruleTotals, backfill });
}

export async function loadRuns(accountId: string): Promise<RunSummary[]> {
  return plain<RunSummary[]>(await listLabRuns(getDb(), accountId));
}
