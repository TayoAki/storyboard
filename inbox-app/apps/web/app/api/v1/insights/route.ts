import { actionsByType, emailsPerDay, insightRuleStats, leadEmails, reliability } from "@app/db";
import { parsePeriod, rangeFor } from "@/components/insights/range";
import { endpoint, ok, parseWith } from "@/lib/api-v1/handler";
import { insightsQuerySchema } from "@/lib/api-v1/schemas";

/** The numbers of the Insights screen for the last 7, 30 (default) or 90 days. */
export const GET = endpoint("read", async ({ db, account, query }) => {
  const { days } = parseWith(insightsQuerySchema, Object.fromEntries(query), "days must be 7, 30 or 90.");
  const period = parsePeriod(days);
  const range = await rangeFor(account.id, period);
  const [perDay, rules, actions, leads, health] = await Promise.all([
    emailsPerDay(db, range), insightRuleStats(db, range), actionsByType(db, range), leadEmails(db, range), reliability(db, range),
  ]);
  return ok({ period, timezone: range.timezone, from: range.start.toISOString(), to: range.end.toISOString(), days: perDay, rules, actions, leads, reliability: health });
});
