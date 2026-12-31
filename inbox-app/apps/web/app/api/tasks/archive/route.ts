import { archiveTasks, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readBody } from "../shared";

const schema = z.strictObject({ id: z.string().max(100).optional() });

/** Put finished tasks away: one, or all of them. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, schema);
  return body.ok ? NextResponse.json({ ok: true, count: await archiveTasks(getDb(), account.id, body.data.id) }) : body.response;
}
