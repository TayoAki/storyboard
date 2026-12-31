import { getDb, reorderSavedReplies } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readBody } from "../../shared";

const schema = z.object({ ids: z.array(z.string().max(80)).min(1, "Send the reply ids in their new order").max(400) });

/** Put the saved replies in the given order. Ids of another account are ignored. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (body.error) return body.error;
  await reorderSavedReplies(getDb(), (await requireAccount()).id, body.data.ids);
  return NextResponse.json({ ok: true });
}
