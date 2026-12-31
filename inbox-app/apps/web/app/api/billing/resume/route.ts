import { resumePlan } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied } from "@/lib/account";
import { billingCaller, billingReply } from "@/lib/billing";
import { audit, needsConfirmation } from "@/lib/security/person";

/** Takes a cancellation back, so the plan renews and is charged again. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const caller = await billingCaller();
  if (caller instanceof NextResponse) return caller;
  const unconfirmed = await needsConfirmation(caller);
  if (unconfirmed) return unconfirmed;
  const result = await resumePlan(caller.context);
  if (result.ok) await audit(caller, "billing_resumed", { mailbox: caller.account.email });
  return billingReply(result);
}
