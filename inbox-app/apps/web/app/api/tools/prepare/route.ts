import { getDb, requestPrepare } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { missing, NOT_UNDERSTOOD, readBody, refused } from "../_lib";

/** Ask the worker once more to work out what a waiting action would send. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, z.object({ actionId: z.string().max(100) }).strict());
  if (!body) return refused(NOT_UNDERSTOOD);
  const done = await requestPrepare(getDb(), (await requireAccount()).id, body.actionId);
  return done ? NextResponse.json({ ok: true }) : missing("action");
}
