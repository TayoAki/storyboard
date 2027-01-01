import { createArchiveBatch, getDb, listArchiveBatches, MAX_SENDERS_LISTED } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Recent "archive existing mail" batches with their progress. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ batches: await listArchiveBatches(getDb(), (await requireAccount()).id) });
}

const schema = z.object({ ids: z.array(z.string().min(1).max(100)).min(1).max(MAX_SENDERS_LISTED), action: z.enum(["archive", "mark_read"]).optional(), name: z.string().trim().min(1).max(80).optional() });

/** Queue a batch for the worker. The web app never touches the mailbox itself. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Choose at least one sender" }, { status: 400 });
  const batch = await createArchiveBatch(getDb(), (await requireAccount()).id, body.data.ids, { action: body.data.action, name: body.data.name });
  if (!batch) return NextResponse.json({ error: "There are no emails from these senders" }, { status: 409 });
  return NextResponse.json({ ok: true, ...batch });
}
