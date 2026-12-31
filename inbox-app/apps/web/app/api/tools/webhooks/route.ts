import { createWebhook, getDb, listWebhooks } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody, refused } from "../_lib";

const schema = z.object({ name: z.string().max(200), url: z.string().max(2000), events: z.array(z.string().max(60)).max(30) }).strict();

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ webhooks: await listWebhooks(getDb(), (await requireAccount()).id) });
}

/** Save a webhook. The signing key is in this answer and in no other. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body) return refused("Give it a name, an address and at least one event.");
  return answer(await createWebhook(getDb(), (await requireAccount()).id, body));
}
