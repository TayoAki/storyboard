import { createGoal, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { readBody, refuse, STATUS } from "@/app/api/reports/shared";
import { goalSchema } from "@/components/reports/schema";
import { devAccessDenied, requireAccount } from "@/lib/account";

export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, goalSchema);
  if (!body.ok) return body.response;
  const result = await createGoal(getDb(), (await requireAccount()).id, body.data);
  return result.ok ? NextResponse.json({ ok: true, id: result.id }) : refuse(result.error, STATUS[result.code]);
}
