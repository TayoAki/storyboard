import { getDb, requestReportSend } from "@app/db";
import { NextResponse } from "next/server";
import { refuse, STATUS, type IdContext } from "@/app/api/reports/shared";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Email the report once to the account's own address. A person pressed the button; the worker sends it. */
export async function POST(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const result = await requestReportSend(getDb(), await requireAccount(), (await params).id);
  return result.ok ? NextResponse.json({ ok: true, id: result.id }) : refuse(result.error, STATUS[result.code]);
}
