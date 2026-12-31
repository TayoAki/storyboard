import { applyDiscountCode } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { billingCaller, billingReply } from "@/lib/billing";
import { bad } from "@/lib/security/person";

const schema = z.object({ code: z.string().trim().min(1).max(100) }).strict();

/** Puts a discount code on the running plan. It can only make it cheaper, so no confirmation is asked. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const caller = await billingCaller();
  if (caller instanceof NextResponse) return caller;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  return parsed.success ? billingReply(await applyDiscountCode(caller.context, parsed.data.code)) : bad("Type the code first.");
}
