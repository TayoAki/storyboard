import { getDb, requestCleanupScan } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { actionSchema, criteriaSchema, idSchema, refused } from "../schema";

const schema = z.object({ criteria: criteriaSchema, action: actionSchema.optional(), presetId: idSchema.nullish() }).strict();

/** Start a preview. Nothing in the mailbox changes: the worker only reads. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return refused(body.error);
  const result = await requestCleanupScan(getDb(), { accountId: (await requireAccount()).id, criteria: body.data.criteria, action: body.data.action, presetId: body.data.presetId ?? null });
  return result.ok ? NextResponse.json({ ok: true, scanId: result.scanId }) : refused(result.error);
}
