import { activityCounts, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** How many items are waiting for review, in progress, and failed. Used by the command palette. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  return NextResponse.json(await activityCounts(getDb(), account.id));
}
