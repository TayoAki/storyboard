import { ensureNotetaker, getDb, notetakerProblem, notetakerUse, saveRecordSettings, wakeNotetaker } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount, requireSession } from "@/lib/account";
import { answer, readBody } from "../shared";

const schema = z.object({ calls: z.enum(["all", "outside", "organised", "chosen"]).nullable(), bot: z.boolean().default(false), notes: z.boolean(), email: z.boolean(), draft: z.boolean() });

/** Which calls are recorded, by whom, and what happens with the notes. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  const db = getDb();
  const account = await requireAccount();
  const use = body.data.bot ? await notetakerUse(db, account.id) : null;
  // Hours that are used up come back; the other two do not by themselves.
  if (use && (!use.ready || !use.inPlan)) return NextResponse.json({ error: notetakerProblem(use) }, { status: use.ready ? 402 : 400 });
  const { user } = await requireSession();
  const saved = await saveRecordSettings(db, account.id, body.data, user.id);
  await ensureNotetaker(db, account.id);
  await wakeNotetaker(db, account.id);
  return answer(saved);
}
