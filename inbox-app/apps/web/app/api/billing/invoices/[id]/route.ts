import { getBillingInvoice } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied } from "@/lib/account";
import { billingCaller, billingRefusal } from "@/lib/billing";
import { bad } from "@/lib/security/person";

/** Sends the payer to an invoice at Stripe: `?as=pdf` or `?as=page`. Asked for freshly each time, because those addresses open without signing in and stop working after a while. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const caller = await billingCaller();
  if (caller instanceof NextResponse) return caller;
  const result = await getBillingInvoice(caller.context, (await params).id);
  if (!result.ok) return billingRefusal(result);
  if (!result.own) return bad("Only the person who pays can open this document.", 403);
  const url = new URL(request.url).searchParams.get("as") === "pdf" ? result.invoice.pdfUrl : result.invoice.pageUrl;
  if (!url) return bad("Stripe has no document for this invoice yet.", 409);
  return NextResponse.redirect(url, { status: 303, headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
