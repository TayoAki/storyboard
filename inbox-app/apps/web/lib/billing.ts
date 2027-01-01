import { runsCompany, seatQuantities, type BillingPlan } from "@app/core";
import { billingAnswer, billingCustomer, billingSetup, companyPeople, companyPlanStatus, currentCompany, getDb, stripeFor, testMode, type BillingActor, type BillingContext, type BillingRefusal, type BillingResult, type SessionView, type Stripe, type StripeAccess } from "@app/db";
import { NextResponse } from "next/server";
import { redirect } from "next/navigation";
import { currentSession } from "./account";
import { bad, requirePerson } from "./security/person";

/** What the billing screens and routes start from. The rules themselves are in packages/db/src/billing. */
let make: (access: StripeAccess) => Stripe = stripeFor;
/** Tests put a stand-in here. Null goes back to the real one. */
export function setBillingStripe(next: ((access: StripeAccess) => Stripe) | null): void {
  make = next ?? stripeFor;
}

function contextFor(actor: BillingActor): BillingContext | null {
  const setup = billingSetup();
  return setup.on ? { db: getDb(), stripe: make(setup), setup, actor } : null;
}
/** The person's part in the company they are looking at. Null for somebody who is in none yet. */
async function actorOf(session: SessionView) {
  const company = await currentCompany(getDb(), session);
  return company && { company, actor: { userId: session.user.id, email: session.user.email, companyId: company.id, role: company.role } satisfies BillingActor };
}

/** For a page: the company's plan and what this person may do about it. Works without a mailbox. Somebody in no company is sent to the Company screen, which explains. */
export async function billingPage() {
  const session = await currentSession();
  if (!session) return null;
  const mine = await actorOf(session);
  if (!mine) redirect("/company");
  const { company, actor } = mine;
  const db = getDb();
  const [status, customer, people] = await Promise.all([companyPlanStatus(db, company.id), billingCustomer(db, company.id, session.user.id), companyPeople(db, company.id)]);
  const payer = status.subscription ? people.find((person) => person.id === status.subscription!.payerId) : undefined;
  const pays = status.subscription?.payerId === session.user.id;
  return {
    user: session.user, company, ...status, context: contextFor(actor), testMode: testMode(billingSetup()), admin: runsCompany(company.role), pays,
    /** Has ever bought something here, so there are invoices and details of theirs at Stripe. */
    customer,
    payerName: status.subscription ? (pays ? "You" : payer ? payer.name?.trim() || payer.email : "Someone who is no longer in the company") : null,
  };
}
export type BillingPage = NonNullable<Awaited<ReturnType<typeof billingPage>>>;
/** For the pages that exist only where plans are sold. The proxy answers a real 404 for them before they run. */
export async function sellingPage() {
  const page = await billingPage();
  return page?.context ? { ...page, context: page.context } : null;
}

/** What a plan costs a company of this size, from Stripe's own prices. `total` is null where Stripe has a price without one amount. */
export const planCost = (page: BillingPage & { context: BillingContext }, plan: BillingPlan & { stripePrice: string }) =>
  billingAnswer(async () => {
    const { stripe } = page.context;
    const { people, extraMailboxes } = seatQuantities(plan, page.seats);
    const [main, extra] = await Promise.all([stripe.price(plan.stripePrice), plan.extraMailboxPrice ? stripe.price(plan.extraMailboxPrice) : null]);
    const rows = [{ key: "people" as const, count: people, each: main!.amount }, ...(extra && extraMailboxes ? [{ key: "mailboxes" as const, count: extraMailboxes, each: extra.amount }] : [])];
    return { ok: true as const, price: main!, extra, rows, total: rows.some((row) => row.each === null) ? null : rows.reduce((sum, row) => sum + row.count * row.each!, 0) };
  });

/** For a route: the caller, or the answer to give instead. Whether they may is decided where the change is made. */
export async function billingCaller() {
  const person = await requirePerson();
  if (person instanceof NextResponse) return person;
  const mine = await actorOf(person.session);
  const context = mine && contextFor(mine.actor);
  if (!context) return billingSetup().on ? bad("You are not in a company yet. Add a mailbox first.", 409) : bad("This installation does not sell plans.", 404);
  return { ...person, company: mine.company, context };
}

const STATUS: Record<BillingRefusal["code"], number> = { not_allowed: 403, not_found: 404, invalid: 400, conflict: 409, unavailable: 503 };
export const billingRefusal = (result: BillingRefusal) => bad(result.error, STATUS[result.code]);
export const billingReply = (result: BillingResult<object>) => (result.ok ? NextResponse.json(result, { headers: { "cache-control": "no-store" } }) : billingRefusal(result));
