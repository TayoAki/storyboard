import { memberAccess, syncCompanyBilling, type Db } from "@app/db";
import * as invoice from "@/app/api/billing/invoices/[id]/route";
import { setBillingStripe } from "@/lib/billing";
import { billingEnv, buy, clientOf, contextFor, newFake } from "../../../packages/db/test/billing-world";
import { ACCOUNT, OTHER, OTHER_USER, USER } from "./helpers";

/** Billing's part of auth-isolation-routes.test.ts: both people have paid, and the invoice of one is asked for by the other. */
export async function billingFixtures(db: Db) {
  // Without limits, so the other areas' fixtures in the same mailbox are not refused.
  Object.assign(process.env, billingEnv([{ id: "free", name: "Test free", price: "nothing", default: true }, { id: "small", name: "Test small", price: "test amount", stripePrice: "price_small" }]));
  const fake = newFake();
  setBillingStripe(() => clientOf(fake));
  for (const [user, mailbox] of [[USER, ACCOUNT], [OTHER_USER, OTHER]] as const) {
    if (!(await memberAccess(db, user, mailbox))) continue;
    const context = await contextFor(db, fake, user, mailbox);
    await buy(context, fake);
    await syncCompanyBilling(db, context.stripe, context.setup, mailbox);
  }
  const [mine] = [...fake.invoices.values()];
  return { invoice: mine!.id as string };
}
export const BILLING_ATTEMPTS = [{ name: "open an invoice", module: invoice, method: "GET", id: "invoice" }] as const;
