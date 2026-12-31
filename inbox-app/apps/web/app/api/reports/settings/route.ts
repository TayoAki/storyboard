import { deleteReportFacts, getDb, saveReportHours } from "@app/db";
import { NextResponse } from "next/server";
import { readBody, refuse } from "@/app/api/reports/shared";
import { hoursSchema } from "@/components/reports/schema";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Working hours for your own response times. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, hoursSchema);
  if (!body.ok) return body.response;
  const result = await saveReportHours(getDb(), (await requireAccount()).id, body.data);
  return result.ok ? NextResponse.json({ ok: true }) : refuse(result.error, 400);
}

/** Turn reports off and delete everything kept for them. Mail is not touched. */
export async function DELETE() {
  const denied = devAccessDenied();
  if (denied) return denied;
  await deleteReportFacts(getDb(), (await requireAccount()).id);
  return NextResponse.json({ ok: true });
}
