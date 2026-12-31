import type { Db } from "../db";
import { enqueue } from "../queue";
import type { BillingSetup } from "./config";
import { endUnknown } from "./endings";
import type { Stripe } from "./stripe";
import { customerByStripeId } from "./store";
import { syncBilling } from "./sync";

/**
 * Events from Stripe. The route verifies the signature and calls
 * receiveBillingEvent, which writes the event down once and queues one job in
 * the same transaction. The job does not believe the event: it only takes
 * from it whose billing to read again.
 */
export const BILLING_EVENT_JOB = "billing-event";
/** Stripe delivers an event for up to three days. Kept longer than that, a late copy is still recognised. */
const KEEP_DAYS = 35;

const RELEVANT = /^(customer\.subscription\.|checkout\.session\.(completed|async_payment_succeeded|expired)$|invoice\.(paid|payment_failed|payment_action_required|voided|marked_uncollectible)$|customer\.discount\.)/;

export type IncomingEvent = { id: string; type: string; createdAt: Date; customerId: string | null; /** For a customer nobody here knows. */ subscriptionId: string | null; installation: string | null };

/** What is used of an event. Null when it does not look like one. */
export function readBillingEvent(rawBody: string): IncomingEvent | null {
  let event: any;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return null;
  }
  if (typeof event?.id !== "string" || !/^evt_[A-Za-z0-9_]{1,250}$/.test(event.id) || typeof event.type !== "string" || typeof event.created !== "number" || typeof event.data?.object !== "object") return null;
  const object = event.data.object ?? {};
  const idOf = (value: any) => (typeof value === "string" ? value : typeof value?.id === "string" ? value.id : null);
  return {
    id: event.id, type: event.type.slice(0, 200), createdAt: new Date(event.created * 1000), customerId: idOf(object.customer),
    subscriptionId: object.object === "subscription" ? idOf(object.id) : idOf(object.subscription),
    installation: typeof object.metadata?.installation === "string" ? object.metadata.installation : null,
  };
}

export async function receiveBillingEvent(db: Db, event: IncomingEvent): Promise<"queued" | "seen" | "ignored"> {
  const wanted = RELEVANT.test(event.type) && event.customerId !== null;
  return db.tx(async (tx) => {
    const rows = await tx.query(
      `insert into billing_events (stripe_event_id, type, stripe_customer_id, event_created_at, processed_at, outcome) values ($1, $2, $3, $4, case when $5 then null else now() end, case when $5 then null else 'ignored' end)
       on conflict (stripe_event_id) do nothing returning 1`,
      [event.id, event.type, wanted ? event.customerId : null, event.createdAt, wanted],
    );
    if (!rows.length) return "seen";
    if (!wanted) return "ignored";
    await enqueue(tx, { type: BILLING_EVENT_JOB, key: `billing-event:${event.id}`, payload: { eventId: event.id, subscriptionId: event.subscriptionId, installation: event.installation }, maxAttempts: 8 });
    return "queued";
  });
}

export async function processBillingEvent(db: Db, stripe: Stripe, setup: Extract<BillingSetup, { on: true }>, job: { eventId: string; subscriptionId?: string | null; installation?: string | null }): Promise<string> {
  const [event] = await db.query("select * from billing_events where stripe_event_id = $1", [job.eventId]);
  if (!event || event.processed_at) return "seen";
  const customer = event.stripe_customer_id ? await customerByStripeId(db, event.stripe_customer_id) : null;
  let outcome = "synced";
  if (customer) await syncBilling(db, stripe, setup, customer.id);
  // Paid for after the person or the mailbox was gone. Only our own: the same Stripe account may serve other things.
  else if (job.subscriptionId && job.installation === setup.origin && !(await customerByStripeId(db, event.stripe_customer_id))) {
    await endUnknown(db, job.subscriptionId);
    outcome = "ended";
  } else outcome = "unknown customer";
  await db.query("update billing_events set processed_at = now(), outcome = $2, stripe_customer_id = null where stripe_event_id = $1 and processed_at is null", [job.eventId, outcome]);
  return outcome;
}

export async function pruneBillingEvents(db: Db, now = new Date()): Promise<void> {
  await db.query("delete from billing_events where received_at < $1::timestamptz - make_interval(days => $2)", [now, KEEP_DAYS]);
  await db.query("delete from jobs where type in ('billing-event', 'billing-sync', 'billing-endings') and status = 'done' and finished_at < $1::timestamptz - interval '7 days'", [now]);
}
