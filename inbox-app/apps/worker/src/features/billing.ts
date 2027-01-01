import {
  BILLING_DAILY_JOB, BILLING_ENDINGS_JOB, BILLING_EVENT_JOB, BILLING_SEATS_JOB, BILLING_SYNC_JOB, billingSetup, checkEverybodyWhoPays, endingsWaiting, processBillingEvent, pruneBillingEvents, queueNextEndings, runBillingEndings, stripeAccess, stripeFor, syncBilling, updateSeats, type Stripe, type StripeAccess,
} from "@app/db";
import { registerHandler } from "../hooks";

/**
 * Billing work that must not be lost when Stripe or this server is down:
 * reading a customer again after an event, and ending what nobody should be
 * charged for any more. None of it touches a mailbox.
 */
let make: (access: StripeAccess) => Stripe = stripeFor;
/** Tests put a stand-in here. Null goes back to the real one. */
export function setStripe(next: ((access: StripeAccess) => Stripe) | null): void {
  make = next ?? stripeFor;
}

registerHandler(BILLING_EVENT_JOB, async ({ db }, job) => {
  const setup = billingSetup();
  // Thrown, not skipped: with the settings put right within the retries nothing is lost, and otherwise it shows as a failed job.
  if (!setup.on) throw new Error("Stripe is not set up on the worker, so an event could not be dealt with");
  await processBillingEvent(db, make(setup), setup, job.payload as { eventId: string; subscriptionId: string | null; installation: string | null });
  await pruneBillingEvents(db);
});

registerHandler(BILLING_SYNC_JOB, async ({ db }, job) => {
  const setup = billingSetup();
  if (setup.on) await syncBilling(db, make(setup), setup, (job.payload as { customerId: string }).customerId);
});

// Somebody joined or left, or a mailbox came or went. Read fresh here, so ten changes in a row end in the right number whatever their order.
registerHandler(BILLING_SEATS_JOB, async ({ db }, job) => {
  const setup = billingSetup();
  if (setup.on) await updateSeats(db, make(setup), setup, (job.payload as { companyId: string }).companyId);
});

registerHandler(BILLING_DAILY_JOB, async ({ db }) => { await checkEverybodyWhoPays(db); });

registerHandler(BILLING_ENDINGS_JOB, async ({ db }) => {
  if (!(await endingsWaiting(db))) return;
  await queueNextEndings(db); // first, so nothing below can end the chain
  const access = stripeAccess();
  if (!access) return console.error("[billing] Subscriptions are waiting to be ended, but the worker has no STRIPE_SECRET_KEY. They are charged until it has.");
  await runBillingEndings(db, make(access), billingSetup());
});
