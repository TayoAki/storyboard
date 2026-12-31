import { openPortal } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { billingCaller, billingReply } from "@/lib/billing";
import { bad, needsConfirmation } from "@/lib/security/person";

const schema = z.object({ task: z.enum(["payment_method_update", "customer_update"]).nullable() }).strict();

/** The address of Stripe's page with the caller's own payment details. openPortal looks only for the caller's own record. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const caller = await billingCaller();
  if (caller instanceof NextResponse) return caller;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return bad("Choose what to change.");
  const unconfirmed = await needsConfirmation(caller);
  if (unconfirmed) return unconfirmed;
  return billingReply(await openPortal(caller.context, parsed.data.task));
}
