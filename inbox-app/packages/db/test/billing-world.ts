import { billingSetup, billingCustomer, companyOf, companyOfMailbox, readBillingEvent, receiveBillingEvent, startCheckout, type BillingContext, type BillingSetup, type Db, type Stripe } from "../src";
import { stripeHttp } from "../src/billing/stripe-http";
import { FakeStripe } from "./fake-stripe";

/** Plans for tests only. The names, amounts and limits are made up; the app itself has none. */
export const TEST_PLANS = [
  { id: "free", name: "Test free", price: "nothing", default: true, limits: { people: 1, aiEmailsPerMonth: 5, apiKeys: 1, webhooks: 1 } },
  { id: "small", name: "Test small", price: "test amount 10", stripePrice: "price_small", limits: { people: 2, aiEmailsPerMonth: 100, apiKeys: 5 } },
  { id: "big", name: "Test big", price: "test amount 30", stripePrice: "price_big", limits: { people: 10 } },
];
export const ORIGIN = "https://app.example";
/** Not shaped like a key of Stripe, on purpose. */
export const HOOK_SECRET = "only-for-tests";
export const billingEnv = (plans: unknown = TEST_PLANS): Record<string, string> => ({ STRIPE_SECRET_KEY: "only-for-tests", STRIPE_WEBHOOK_SECRET: HOOK_SECRET, APP_URL: ORIGIN, SITE_PLANS_JSON: JSON.stringify(plans) });

export const newFake = () => new FakeStripe({ price_small: { amount: 1000 }, price_big: { amount: 3000 }, price_gone: { amount: 500, active: false } });
export const clientOf = (fake: FakeStripe): Stripe => stripeHttp({ secretKey: "only-for-tests", base: "https://stripe.example", fetcher: fake.fetch });

export async function contextFor(db: Db, fake: FakeStripe, userId: string, mailboxId: string, plans?: unknown): Promise<BillingContext> {
  const company = await companyOf(db, userId, (await companyOfMailbox(db, mailboxId))!);
  const [user] = await db.query<{ email: string }>("select email from users where id = $1", [userId]);
  if (!company || !user) throw new Error("not in this company");
  const actor = { userId, email: user.email, companyId: company.id, role: company.role };
  return { db, stripe: clientOf(fake), setup: billingSetup(billingEnv(plans)) as Extract<BillingSetup, { on: true }>, actor };
}

/** Everything Stripe has to say and has not said yet. Returns the events, for delivering them again. */
export async function deliverEvents(db: Db, fake: FakeStripe, order: (events: any[]) => any[] = (events) => events) {
  const events = order(fake.events.splice(0));
  for (const event of events) await receiveBillingEvent(db, readBillingEvent(JSON.stringify(event))!);
  return events;
}

/** The person buys a plan and pays. Nothing has been told to the app yet. */
export async function buy(context: BillingContext, fake: FakeStripe, planId = "small") {
  const started = await startCheckout(context, { planId });
  if (!started.ok) throw new Error(started.error);
  const customer = (await billingCustomer(context.db, context.actor.companyId, context.actor.userId))!;
  return fake.pay(customer.openCheckoutId!);
}
