import { getDb, getToolCall } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { missing, type Ctx } from "../../_lib";

/** How one call stands, for a screen that waits for its answer. */
export async function GET(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const call = await getToolCall(getDb(), (await requireAccount()).id, (await params).id);
  if (!call) return missing("call");
  const { id, status, result, error } = call;
  return NextResponse.json({ id, status, result, error }, { headers: { "cache-control": "no-store" } });
}
