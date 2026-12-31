import { deleteSavedReport, getDb, updateSavedReport } from "@app/db";
import { NextResponse } from "next/server";
import { readBody, refuse, STATUS, type IdContext } from "@/app/api/reports/shared";
import { savedSchema } from "@/components/reports/schema";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Replace a report's settings and move its next email to match. */
export async function PUT(request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, savedSchema);
  if (!body.ok) return body.response;
  const result = await updateSavedReport(getDb(), (await requireAccount()).id, (await params).id, body.data);
  return result.ok ? NextResponse.json({ ok: true, id: result.id, next: result.next }) : refuse(result.error, STATUS[result.code]);
}

export async function DELETE(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return (await deleteSavedReport(getDb(), (await requireAccount()).id, (await params).id)) ? NextResponse.json({ ok: true }) : refuse("This report no longer exists.", 404);
}
