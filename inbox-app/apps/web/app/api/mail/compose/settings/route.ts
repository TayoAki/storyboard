import { getComposeSettings, getDb, MAX_UNDO_SECONDS, saveComposeSettings } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({ undoSeconds: z.number().int().min(0).max(MAX_UNDO_SECONDS) });

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ settings: await getComposeSettings(getDb(), (await requireAccount()).id) });
}

export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refuse(400, `The undo time must be a whole number of seconds from 0 to ${MAX_UNDO_SECONDS}.`);
  const account = await requireAccount();
  return NextResponse.json({ ok: true, settings: await saveComposeSettings(getDb(), account.id, parsed.data) });
}
