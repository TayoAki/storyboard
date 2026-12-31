import { clearStatusLabels, getDb, getStatusLabelSettings, saveStatusLabels } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const name = z.string().max(200);
const schema = z.object({ needsReply: name, waiting: name, done: name });

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ settings: await getStatusLabelSettings(getDb(), (await requireAccount()).id) });
}

/** Turn the labels on, or rename them. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Name all three labels." }, { status: 400 });
  const result = await saveStatusLabels(getDb(), (await requireAccount()).id, parsed.data);
  return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: Object.values(result.issues)[0], issues: result.issues }, { status: 400 });
}

/** Turn the labels off and take every one the app added out of the mailbox. */
export async function DELETE() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ ok: true, ...(await clearStatusLabels(getDb(), (await requireAccount()).id)) });
}
