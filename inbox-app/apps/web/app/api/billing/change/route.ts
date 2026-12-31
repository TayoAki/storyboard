import { changePlan } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { billingCaller, billingReply } from "@/lib/billing";
import { audit, bad, needsConfirmation } from "@/lib/security/person";

/** `at` and `dueNow` are what the preview showed: the change is made for exactly that, or not at all. */
const schema = z.object({ planId: z.string().min(1).max(40), at: z.iso.datetime(), dueNow: z.number().int() }).strict();

export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const caller = await billingCaller();
  if (caller instanceof NextResponse) return caller;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return bad("Open the plan again and look at the cost first.");
  const unconfirmed = await needsConfirmation(caller);
  if (unconfirmed) return unconfirmed;
  const result = await changePlan(caller.context, parsed.data);
  if (result.ok) await audit(caller, "billing_changed", { mailbox: caller.account.email, plan: caller.context.setup.plans.find((plan) => plan.id === parsed.data.planId)?.name });
  return billingReply(result);
}
