import { bulkDecide, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({
  items: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        decision: z.enum(["approve", "reject"]),
        // Only the text can be edited. The recipient always stays what policy checked.
        edited: z.object({ subject: z.string().max(300).optional(), body: z.string().max(10000).optional(), value: z.string().max(1000).optional() }).optional(),
      }),
    )
    .min(1)
    .max(200),
});

/**
 * Approve or reject many review items. Always answers 200 with one result per
 * item; items that are not the account's are reported as not found. Safe to
 * send again after a dropped connection.
 */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Choose between 1 and 200 items to approve or reject." }, { status: 400 });
  const account = await requireAccount();
  const results = await bulkDecide(getDb(), account.id, body.data.items);
  const failed = results.filter((result) => !result.ok).length;
  return NextResponse.json({ ok: failed === 0, done: results.length - failed, failed, results });
}
