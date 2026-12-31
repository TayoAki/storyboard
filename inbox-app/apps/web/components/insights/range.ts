import { getDb, getDigestSettings, INSIGHT_PERIODS, insightRange, type InsightRange } from "@app/db";

export type Period = (typeof INSIGHT_PERIODS)[number];

/** The period from `?days=`: 7, 30 or 90. Anything else means 30. */
export function parsePeriod(value: string | string[] | null | undefined): Period {
  const days = Number(Array.isArray(value) ? value[0] : value);
  return (INSIGHT_PERIODS as readonly number[]).includes(days) ? (days as Period) : 30;
}

/** Days are counted in the time zone the user chose for their digest (UTC until they choose one). */
export async function rangeFor(accountId: string, period: Period): Promise<InsightRange> {
  const { timezone } = await getDigestSettings(getDb(), accountId);
  return insightRange(accountId, period, timezone);
}
