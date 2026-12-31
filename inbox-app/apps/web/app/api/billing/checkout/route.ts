import { startCheckout } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { billingCaller, billingReply } from "@/lib/billing";
import { audit, bad, needsConfirmation } from "@/lib/security/person";

const schema = z.object({ planId: z.string().min(1).max(40), code: z.string().trim().max(100).optional() }).strict();

/** Starts a purchase and answers with the address of Stripe's page, where the card is typed. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const caller = await billingCaller();
  if (caller instanceof NextResponse) return caller;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return bad("Choose a plan first.");
  const unconfirmed = await needsConfirmation(caller);
  if (unconfirmed) return unconfirmed;
  const result = await startCheckout(caller.context, parsed.data);
  if (result.ok) await audit(caller, "billing_checkout", { mailbox: caller.account.email, plan: caller.context.setup.plans.find((plan) => plan.id === parsed.data.planId)?.name });
  return billingReply(result);
}
