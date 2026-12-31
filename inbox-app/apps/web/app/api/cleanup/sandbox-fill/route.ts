import { fillSandboxWithOldMail, getDb, OLD_MAIL_FILL_DEFAULT, OLD_MAIL_FILL_MAX } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { refused } from "../schema";

const schema = z.object({ count: z.number().int().min(1).max(OLD_MAIL_FILL_MAX).default(OLD_MAIL_FILL_DEFAULT) }).strict();

/**
 * Sandbox accounts only: add a few thousand made-up, back-dated conversations
 * so cleanup can be tried at a realistic size. No event is recorded for them,
 * so no rule runs and nothing is sent. Refused for a real mailbox.
 */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse((await request.json().catch(() => null)) ?? {});
  if (!body.success) return refused(`Choose between 1 and ${OLD_MAIL_FILL_MAX.toLocaleString("en-US")} conversations.`);
  const account = await requireAccount();
  if (account.provider !== "sandbox") return refused("Sample mail can only be added to a sandbox mailbox.", 403);
  const started = Date.now();
  const result = await fillSandboxWithOldMail(getDb(), account, { count: body.data.count });
  return result.ok ? NextResponse.json({ ...result, ms: Date.now() - started }) : refused(result.error, 409);
}
