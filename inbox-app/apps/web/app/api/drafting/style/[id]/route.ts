import { PROFILE_LIMITS } from "@app/core";
import { decideStyleRun, getDb, getStyleRun } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { fail, notFound, readBody, type IdCtx } from "../../shared";

/** Polled while the worker reads the sent mail. */
export async function GET(_request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const run = await getStyleRun(getDb(), (await requireAccount()).id, (await params).id);
  return run ? NextResponse.json({ run }) : notFound();
}

const schema = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("accepted"),
    description: z.string().trim().min(1, "The description is empty. Write something, or discard it.").max(PROFILE_LIMITS.learnedStyle, `Keep the description under ${PROFILE_LIMITS.learnedStyle} characters`),
  }),
  z.object({ outcome: z.literal("discarded") }),
]);

/** Use the description (as edited) from now on, or throw it away. Until accepted it is not used in any draft. */
export async function PATCH(request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (body.error) return body.error;
  const db = getDb();
  const account = await requireAccount();
  const { id } = await params;
  if (!(await getStyleRun(db, account.id, id))) return notFound();
  const done = await decideStyleRun(db, account.id, id, body.data);
  return done ? NextResponse.json({ ok: true }) : fail("This description is no longer waiting for a decision.", 409);
}
