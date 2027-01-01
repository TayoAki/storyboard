import { isSnoozeChoice, snoozeUntil } from "@app/core";
import { getAccountSettings, getDb, MAX_SNOOZE_AT_ONCE, snoozeThreads } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readInput } from "../_input";

const schema = z.object({
  threads: z.array(z.object({ threadId: z.string().min(1).max(300), subject: z.string().max(2000).optional(), who: z.string().max(500).optional() })).min(1).max(MAX_SNOOZE_AT_ONCE),
  /** One of the ready-made times, or `until`. */
  choice: z.string().max(20).optional(),
  until: z.string().datetime({ offset: true }).optional(),
});

/** Put conversations aside until a time. The worker takes them out of the inbox, and brings them back. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = await readInput(request, schema, `Choose up to ${MAX_SNOOZE_AT_ONCE} conversations and a time.`);
  if ("refused" in input) return input.refused;
  const { choice, until: moment, threads } = input.value;
  const account = await requireAccount();
  const db = getDb();
  const until = isSnoozeChoice(choice) ? snoozeUntil(choice, new Date(), (await getAccountSettings(db, account.id)).timezone) : moment ? new Date(moment) : null;
  if (!until) return refuse(400, "Choose a day and a time.");
  const result = await snoozeThreads(db, { accountId: account.id, until, threads });
  return result.ok ? NextResponse.json({ ok: true, batchId: result.batchId, count: result.count, ids: result.ids, until: until.toISOString() }) : refuse(400, result.error);
}
