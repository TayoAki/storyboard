import { changeScheduled, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const id = z.string().min(1).max(100);
const schema = z.object({
  items: z
    .array(
      z.discriminatedUnion("change", [
        z.object({ id, change: z.literal("cancel") }),
        z.object({ id, change: z.literal("run_now") }),
        z.object({ id, change: z.literal("reschedule"), runAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)) }),
      ]),
    )
    .min(1)
    .max(200),
});

/**
 * Cancel, run now or move scheduled actions, one or many. Always answers 200
 * with one result per item; items that are not the account's are reported as
 * not found. Safe to send again after a dropped connection.
 */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Choose between 1 and 200 scheduled actions, and what to do with each." }, { status: 400 });
  const account = await requireAccount();
  const results = await changeScheduled(getDb(), account.id, body.data.items);
  const failed = results.filter((result) => !result.ok).length;
  return NextResponse.json({ ok: failed === 0, done: results.length - failed, failed, results });
}
