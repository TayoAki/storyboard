import { readSearch } from "@app/core";
import { getDb, searchMail } from "@app/db";
import { NextResponse } from "next/server";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { mailError } from "../_lib";

export const dynamic = "force-dynamic";

/** One page of conversations that match a search (the fields of `SearchFields`, as in the address of the search page). Read-only. */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const { fields, problems } = readSearch(params);
  if (problems.length > 0) return refuse(400, problems[0]!.message);
  try {
    const page = await searchMail(getDb(), await requireAccount(), fields, { cursor: params.cursor?.slice(0, 4000) || undefined, limit: 50 });
    return NextResponse.json(page, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return mailError(error);
  }
}
