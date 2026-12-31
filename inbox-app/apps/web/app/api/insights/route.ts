import { actionsByType, emailsPerDay, getDb, leadEmails, reliability, insightRuleStats } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { parsePeriod, rangeFor } from "@/components/insights/range";
import { devAccessDenied, requireAccount } from "@/lib/account";

const query = z.object({ days: z.enum(["7", "30", "90"]).optional() });

/** Every insight for the current account as JSON. `?days=` is 7, 30 (default) or 90. */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return NextResponse.json({ error: "days must be 7, 30 or 90" }, { status: 400 });

  const account = await requireAccount();
  const period = parsePeriod(parsed.data.days);
  const range = await rangeFor(account.id, period);
  const db = getDb();
  const [days, rules, actions, leads, health] = await Promise.all([
    emailsPerDay(db, range), insightRuleStats(db, range), actionsByType(db, range), leadEmails(db, range), reliability(db, range),
  ]);
  return NextResponse.json({ period, timezone: range.timezone, from: range.start, to: range.end, days, rules, actions, leads, reliability: health });
}
