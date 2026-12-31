import { activityCounts, getActivityRows, getDb, listActivitySince } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { parseFilters } from "@/components/activity/filters";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({
  /** The page's query string, so new rows respect the filters. */
  query: z.string().max(1000).default(""),
  /** Cursor of the newest row on screen. */
  after: z.string().max(400).nullable().default(null),
  /** Rows on screen whose state should be refreshed. */
  ids: z.array(z.string().max(100)).max(500).default([]),
});

/** What changed since the list was loaded: new rows, and the current state of rows already shown. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const account = await requireAccount();
  const db = getDb();
  const filters = parseFilters(new URLSearchParams(body.data.query));
  const [fresh, current, counts] = await Promise.all([
    listActivitySince(db, account.id, filters, body.data.after),
    getActivityRows(db, account.id, body.data.ids),
    activityCounts(db, account.id),
  ]);
  return NextResponse.json({ fresh, current, counts });
}
