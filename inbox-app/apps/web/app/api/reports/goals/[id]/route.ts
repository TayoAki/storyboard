import { deleteGoal, getDb, updateGoal } from "@app/db";
import { NextResponse } from "next/server";
import { readBody, refuse, STATUS, type IdContext } from "@/app/api/reports/shared";
import { goalSchema } from "@/components/reports/schema";
import { devAccessDenied, requireAccount } from "@/lib/account";

export async function PUT(request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, goalSchema);
  if (!body.ok) return body.response;
  const result = await updateGoal(getDb(), (await requireAccount()).id, (await params).id, body.data);
  return result.ok ? NextResponse.json({ ok: true }) : refuse(result.error, STATUS[result.code]);
}

export async function DELETE(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return (await deleteGoal(getDb(), (await requireAccount()).id, (await params).id)) ? NextResponse.json({ ok: true }) : refuse("This goal no longer exists.", 404);
}
