import { cancelPlan } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied } from "@/lib/account";
import { billingCaller, billingReply } from "@/lib/billing";
import { audit, needsConfirmation } from "@/lib/security/person";

/** Any admin, and whoever pays whatever their role is: cancelPlan decides. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const caller = await billingCaller();
  if (caller instanceof NextResponse) return caller;
  const unconfirmed = await needsConfirmation(caller);
  if (unconfirmed) return unconfirmed;
  const result = await cancelPlan(caller.context);
  if (result.ok) await audit(caller, "billing_cancelled", { mailbox: caller.account.email });
  return billingReply(result);
}
