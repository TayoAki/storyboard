import { getDb, listCleanupRuns, requestCleanupRun } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { actionSchema, idSchema, refused } from "../schema";

/** The account's cleanup runs, newest first. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ runs: await listCleanupRuns(getDb(), (await requireAccount()).id) });
}

const schema = z.object({ scanId: idSchema, action: actionSchema, expectedCount: z.number().int().min(1).max(1_000_000) }).strict();

/**
 * Start a run from a finished preview. `expectedCount` is the number the
 * person saw in the confirmation; if the run would act on a different number
 * it is refused. The web app only queues the work: the worker changes mail.
 */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return refused(body.error);
  const result = await requestCleanupRun(getDb(), { accountId: (await requireAccount()).id, ...body.data });
  return result.ok ? NextResponse.json({ ok: true, runId: result.runId, total: result.total }) : refused(result.error, 409);
}
