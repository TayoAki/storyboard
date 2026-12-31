import { liveSubscription, refreshBilling } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied } from "@/lib/account";
import { billingCaller, billingRefusal } from "@/lib/billing";

/** Reads this mailbox's subscription from Stripe now, for somebody who just paid and does not want to wait for the event. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const caller = await billingCaller();
  if (caller instanceof NextResponse) return caller;
  const result = await refreshBilling(caller.context);
  if (!result.ok) return billingRefusal(result);
  return NextResponse.json({ ok: true, status: (await liveSubscription(caller.db, caller.account.id))?.status ?? null });
}
