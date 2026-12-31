import { getDb, usage, usageCsv } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { parsePeriod, rangeFor } from "@/components/insights/range";
import { devAccessDenied, requireAccount } from "@/lib/account";

const query = z.object({ days: z.enum(["7", "30", "90"]).optional() });

/** The daily usage table as a CSV download. */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return NextResponse.json({ error: "days must be 7, 30 or 90" }, { status: 400 });

  const account = await requireAccount();
  const range = await rangeFor(account.id, parsePeriod(parsed.data.days));
  const csv = usageCsv(await usage(getDb(), range));
  return new NextResponse(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="usage-${range.days[0]}-to-${range.days.at(-1)}.csv"`,
      "cache-control": "no-store",
    },
  });
}
