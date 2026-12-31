import { getDb, getWebhook, removeWebhook, updateWebhook } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, missing, NOT_UNDERSTOOD, readBody, refused, type Ctx } from "../../_lib";

const schema = z.object({ name: z.string().max(200), url: z.string().max(2000), events: z.array(z.string().max(60)).max(30), paused: z.boolean() }).partial().strict();

export async function PATCH(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body) return refused(NOT_UNDERSTOOD);
  const { id } = await params;
  const account = await requireAccount();
  if (!(await getWebhook(getDb(), account.id, id))) return missing("webhook");
  return answer(await updateWebhook(getDb(), account.id, id, body));
}

export async function DELETE(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const done = await removeWebhook(getDb(), (await requireAccount()).id, (await params).id);
  return done ? NextResponse.json({ ok: true }) : missing("webhook");
}
