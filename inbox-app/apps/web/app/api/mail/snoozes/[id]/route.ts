import { isSnoozeChoice, snoozeUntil } from "@app/core";
import { getAccountSettings, getDb, moveSnooze, returnSnooze } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readInput } from "../../_input";

type Context = { params: Promise<{ id: string }> };
const schema = z.object({ choice: z.string().max(20).optional(), until: z.string().datetime({ offset: true }).optional() });
const MISSING = "That conversation is not snoozed.";

/** Another time. */
export async function PUT(request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = await readInput(request, schema, "Choose a day and a time.");
  if ("refused" in input) return input.refused;
  const account = await requireAccount();
  const db = getDb();
  const { choice, until } = input.value;
  const at = isSnoozeChoice(choice) ? snoozeUntil(choice, new Date(), (await getAccountSettings(db, account.id)).timezone) : new Date(until ?? NaN);
  const moved = await moveSnooze(db, { accountId: account.id, id: (await params).id, until: at });
  return moved.ok ? NextResponse.json({ ok: true, until: at.toISOString() }) : refuse(moved.missing ? 404 : 400, moved.error);
}

/** Bring it back to the inbox now. */
export async function DELETE(_request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const batchId = await returnSnooze(getDb(), { accountId: (await requireAccount()).id, id: (await params).id, reason: "by_hand" });
  return batchId ? NextResponse.json({ ok: true, batchId }) : refuse(404, MISSING);
}
