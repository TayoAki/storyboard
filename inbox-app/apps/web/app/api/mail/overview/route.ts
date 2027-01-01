import { getDb, mailOverview } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { mailError } from "../_lib";

export const dynamic = "force-dynamic";

/** What the sidebar and the inbox tabs show beside the list: the labels, and how many conversations are where. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  try {
    const account = await requireAccount();
    return NextResponse.json({ mailbox: account.id, ...(await mailOverview(getDb(), account)) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return mailError(error);
  }
}
