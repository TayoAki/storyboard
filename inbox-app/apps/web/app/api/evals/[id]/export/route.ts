import { exportEvalRun, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { evalsHidden, missing } from "@/components/evals/access";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** The whole run as one JSON file, in the format the command line writes. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied() ?? evalsHidden();
  if (denied) return denied;
  const account = await requireAccount();
  const file = await exportEvalRun(getDb(), account.id, (await params).id);
  if (!file) return missing();
  return new NextResponse(JSON.stringify(file, null, 1), { headers: { "content-type": "application/json", "content-disposition": `attachment; filename="eval-${String(file.suite)}.json"`, "cache-control": "no-store" } });
}
