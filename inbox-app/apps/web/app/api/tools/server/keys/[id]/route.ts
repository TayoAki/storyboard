import { getDb, setMayPropose } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { missing, NOT_UNDERSTOOD, readBody, refused, type Ctx } from "../../../_lib";

/** Whether an API key may put proposals in the review queue. */
export async function PATCH(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, z.object({ mayPropose: z.boolean() }).strict());
  if (!body) return refused(NOT_UNDERSTOOD);
  const result = await setMayPropose(getDb(), (await requireAccount()).id, (await params).id, body.mayPropose);
  if (result.ok) return NextResponse.json(result);
  return result.missing ? missing("key") : refused(result.error);
}
