import { createSavedReport, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { readBody, refuse, STATUS } from "@/app/api/reports/shared";
import { savedSchema } from "@/components/reports/schema";
import { devAccessDenied, requireAccount } from "@/lib/account";

export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, savedSchema);
  if (!body.ok) return body.response;
  const result = await createSavedReport(getDb(), (await requireAccount()).id, body.data);
  return result.ok ? NextResponse.json({ ok: true, id: result.id, next: result.next }) : refuse(result.error, STATUS[result.code]);
}
