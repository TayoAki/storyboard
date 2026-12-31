import { deleteFact, getDb, updateFact } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { factSchema, notFound, readBody, type IdCtx } from "../../shared";

export async function PUT(request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, factSchema);
  if (body.error) return body.error;
  const fact = await updateFact(getDb(), (await requireAccount()).id, (await params).id, body.data);
  return fact ? NextResponse.json({ fact }) : notFound();
}

export async function DELETE(_request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const done = await deleteFact(getDb(), (await requireAccount()).id, (await params).id);
  return done ? NextResponse.json({ ok: true }) : notFound();
}
