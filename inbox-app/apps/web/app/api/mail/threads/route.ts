import { getDb, listMailThreads } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { mailError, parseListParams } from "../_lib";

export const dynamic = "force-dynamic";

/** One page of conversations for a view, label, search and unread filter. Read-only. */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = parseListParams(new URL(request.url).searchParams);
  if (!input) return NextResponse.json({ error: "That view or filter is not valid." }, { status: 400 });
  try {
    return NextResponse.json(await listMailThreads(getDb(), await requireAccount(), input), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return mailError(error);
  }
}
