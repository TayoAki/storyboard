import { billingSetup, getDb, readBillingEvent, receiveBillingEvent, verifyStripeSignature } from "@app/db";
import { NextResponse } from "next/server";

/** Far more than any event Stripe sends. */
const MAX_BYTES = 1_000_000;

/**
 * Where Stripe says that something changed. Open to the internet by design:
 * the signature over the exact bytes is the only thing that lets a request in.
 * It stores the event's id once and leaves the work to the worker, which reads
 * the truth from Stripe again. Nothing here acts on what the event claims.
 */
export async function POST(request: Request) {
  const setup = billingSetup();
  if (!setup.on) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) return NextResponse.json({ error: "Too large" }, { status: 413 });
  const rawBody = await request.text();
  if (rawBody.length > MAX_BYTES) return NextResponse.json({ error: "Too large" }, { status: 413 });
  if (!verifyStripeSignature({ rawBody, header: request.headers.get("stripe-signature"), secret: setup.webhookSecret })) return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  const event = readBillingEvent(rawBody);
  // Signed by Stripe, but in a form this version does not know. Asking for it again would not help.
  if (!event) return NextResponse.json({ received: true, ignored: true });
  const outcome = await receiveBillingEvent(getDb(), event);
  return NextResponse.json({ received: true, ...(outcome === "queued" ? {} : { ignored: true }) });
}
