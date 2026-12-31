import { getConnection, getDb, removeConnection, updateConnection } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, missing, NOT_UNDERSTOOD, readBody, refused, type Ctx } from "../../_lib";

const schema = z.object({ name: z.string().max(200), paused: z.boolean(), secret: z.string().max(5000) }).partial().strict();

export async function GET(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const connection = await getConnection(getDb(), (await requireAccount()).id, (await params).id);
  return connection ? NextResponse.json({ connection }) : missing("connection");
}

/** Rename, pause or resume, or replace the key. The address never changes. */
export async function PATCH(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body) return refused(NOT_UNDERSTOOD);
  const { id } = await params;
  const account = await requireAccount();
  if (!(await getConnection(getDb(), account.id, id))) return missing("connection");
  return answer(await updateConnection(getDb(), account.id, id, body));
}

export async function DELETE(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  const account = await requireAccount();
  if (!(await getConnection(getDb(), account.id, id))) return missing("connection");
  const result = await removeConnection(getDb(), account.id, id);
  return NextResponse.json(result, { status: result.ok ? 200 : 409 });
}
