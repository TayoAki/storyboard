import { getDb, mailReaderFor } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { mailError } from "../_lib";

export const dynamic = "force-dynamic";

/** The mailbox's labels, for the folder list and the label picker. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  try {
    return NextResponse.json({ labels: await mailReaderFor(getDb(), await requireAccount()).listLabels() }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return mailError(error);
  }
}
