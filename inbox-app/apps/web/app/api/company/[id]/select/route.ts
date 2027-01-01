import { selectCompany } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied } from "@/lib/account";
import { companyCaller } from "@/lib/company";

/** Look at this company in this browser. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const caller = await companyCaller(params);
  if (caller instanceof NextResponse) return caller;
  await selectCompany(caller.db, { sessionId: caller.session.id, userId: caller.userId, companyId: caller.company.id });
  return NextResponse.json({ ok: true });
}
