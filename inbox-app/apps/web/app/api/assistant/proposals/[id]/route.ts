import { decideProposal, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { fail, readBody, type IdCtx } from "../../shared";

const schema = z.object({ status: z.enum(["accepted", "dismissed"]), ruleId: z.string().max(80).optional() });

/**
 * Record what the user decided about a suggestion. This changes no rule: the
 * page applies an accepted suggestion through /api/rules first, then calls this.
 */
export async function PATCH(request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (body.error) return body.error;
  const done = await decideProposal(getDb(), (await requireAccount()).id, (await params).id, body.data.status, body.data.ruleId);
  return done ? NextResponse.json({ ok: true }) : fail("That suggestion was already decided or no longer exists.", 409);
}
