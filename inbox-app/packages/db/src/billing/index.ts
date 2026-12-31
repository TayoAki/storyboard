/**
 * Plans and billing.
 *
 * WHO PAYS. A plan belongs to a mailbox, with everybody in its team, and the
 * person who bought it pays for it. Not to a person, because
 *  - what a plan limits (people, emails read by the AI, keys, webhooks) is
 *    counted per mailbox already, and so are the roles that decide who may buy;
 *  - someone who works in three mailboxes should not carry one bill for three
 *    companies, and a colleague should not lose the plan because a different
 *    person than the one who pays opened the app.
 * The price of that choice is that the payer and the mailbox can part ways:
 *  - ownership is handed over: the old owner's subscription ends with the
 *    period already paid. The new owner buys with their own details.
 *  - the payer leaves, is removed, or closes their account: the same.
 *  - the mailbox is removed: the subscription ends at once.
 * All of this is noted by the database (triggers in migration 340, and one
 * call in requestClosure) in the same transaction as the event itself, and
 * carried out by the worker. So nothing has to wait for Stripe. If a payment is overdue the
 * subscription ends at once, or Stripe would go on trying the card.
 *
 * WHO MAY. Buying needs an admin. What raises a bill (another plan, taking a
 * cancellation back) needs the payer, who must still be an admin: nobody
 * spends on a colleague's card. Ending it is open to any admin and to the
 * payer whatever their role is now: leaving is never blocked.
 *
 * WHAT IS TRUE. Stripe is. An event only says "look again": every change here
 * is written from a fresh read of Stripe, one mailbox at a time, so events may
 * come late, twice or in any order.
 */
export * from "./config";
export * from "./stripe";
export * from "./signature";
export * from "./store";
export * from "./sync";
export * from "./events";
export * from "./endings";
export * from "./limits";
export * from "./purchase";
export * from "./change";
