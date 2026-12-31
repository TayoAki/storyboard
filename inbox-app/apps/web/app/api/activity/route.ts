import { getDb, listActivity } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { parseFilters } from "@/components/activity/filters";
import { devAccessDenied, requireAccount } from "@/lib/account";

const paging = z.object({ before: z.string().max(400).optional(), limit: z.coerce.number().int().min(1).max(100).optional() });

/** One page of the Activity list. Filters are the same query parameters the page uses. */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const query = new URL(request.url).searchParams;
  const page = paging.safeParse({ before: query.get("before") ?? undefined, limit: query.get("limit") ?? undefined });
  if (!page.success) return NextResponse.json({ error: "Invalid paging" }, { status: 400 });
  const account = await requireAccount();
  return NextResponse.json(await listActivity(getDb(), account.id, parseFilters(query), page.data));
}
