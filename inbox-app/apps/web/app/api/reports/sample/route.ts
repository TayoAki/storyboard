import { fillReportSample, getDb, removeReportSample } from "@app/db";
import { NextResponse } from "next/server";
import { refuse } from "@/app/api/reports/shared";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Sandbox accounts only: made-up mail to see the reports with. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const result = await fillReportSample(getDb(), await requireAccount());
  return result.ok ? NextResponse.json({ ok: true, messages: result.messages }) : refuse(result.error, 409);
}

export async function DELETE() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return (await removeReportSample(getDb(), await requireAccount())) ? NextResponse.json({ ok: true }) : refuse("There is no sample data to remove.", 409);
}
