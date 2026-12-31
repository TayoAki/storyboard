import { may } from "@app/core";
import { billingCustomer, billingSetup, getDb, listMembers, memberName, planStatus, stripeFor, testMode, type Actor, type BillingContext, type BillingRefusal, type BillingResult, type Stripe, type StripeAccess } from "@app/db";
import { NextResponse } from "next/server";
import { currentMember } from "./account";
import { bad, requirePersonWithMailbox } from "./security/person";

/** What the billing screens and routes start from. The rules themselves are in packages/db/src/billing. */
let make: (access: StripeAccess) => Stripe = stripeFor;
/** Tests put a stand-in here. Null goes back to the real one. */
export function setBillingStripe(next: ((access: StripeAccess) => Stripe) | null): void {
  make = next ?? stripeFor;
}

function contextFor(actor: Actor): BillingContext | null {
  const setup = billingSetup();
  return setup.on ? { db: getDb(), stripe: make(setup), setup, actor } : null;
}

/** For a page: the mailbox's plan and what this person may do about it. Null when signed out or without a mailbox. */
export async function billingPage() {
  const member = await currentMember();
  if (!member) return null;
  const db = getDb();
  const [status, customer, members] = await Promise.all([planStatus(db, member.account.id), billingCustomer(db, member.account.id, member.user.id), listMembers(db, member.account.id)]);
  const payer = status.subscription ? members.find((person) => person.id === status.subscription!.payerId) : undefined;
  const admin = may(member.actor, "mailbox");
  const pays = status.subscription?.payerId === member.user.id;
  return {
    ...member, ...status, context: contextFor(member.actor), testMode: testMode(billingSetup()), admin, pays,
    /** Has ever bought something here, so there are invoices and details of theirs at Stripe. */
    customer,
    payerName: status.subscription ? (pays ? "You" : payer ? memberName(payer) : "Someone who is no longer in the team") : null,
  };
}
export type BillingPage = NonNullable<Awaited<ReturnType<typeof billingPage>>>;
/** For the pages that exist only where plans are sold. The proxy answers a real 404 for them before they run. */
export async function sellingPage() {
  const page = await billingPage();
  return page?.context ? { ...page, context: page.context } : null;
}

/** For a route: the caller, or the answer to give instead. */
export async function billingCaller() {
  const person = await requirePersonWithMailbox();
  if (person instanceof NextResponse) return person;
  const context = contextFor(person.actor);
  return context ? { ...person, context } : bad("This installation does not sell plans.", 404);
}

const STATUS: Record<BillingRefusal["code"], number> = { not_allowed: 403, not_found: 404, invalid: 400, conflict: 409, unavailable: 503 };
export const billingRefusal = (result: BillingRefusal) => bad(result.error, STATUS[result.code]);
export const billingReply = (result: BillingResult<object>) => (result.ok ? NextResponse.json(result, { headers: { "cache-control": "no-store" } }) : billingRefusal(result));
