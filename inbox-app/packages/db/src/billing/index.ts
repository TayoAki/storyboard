/**
 * Plans and billing.
 *
 * WHO PAYS. A plan belongs to a company (companies.ts) with all its mailboxes
 * and people, and the person who bought it pays for it. The price of that is
 * that the payer and the company can part ways:
 *  - the company is handed over: the old owner's subscription ends with the
 *    period already paid. The new owner buys with their own details.
 *  - the payer leaves, is removed, or closes their account: the same.
 *  - the company goes, with its last person: the subscription ends at once.
 * All of this is noted by the database (triggers in migrations 340 and 540,
 * and one call in requestClosure) in the same transaction as the event itself,
 * and carried out by the worker. So nothing has to wait for Stripe. If a
 * payment is overdue the subscription ends at once, or Stripe would go on
 * trying the card. Removing a mailbox ends nothing: the company is still there.
 *
 * HOW MANY. A plan with "perPerson" is charged for everybody who works in one
 * of the company's mailboxes, and for the mailboxes above those included
 * (seats.ts). Triggers notice every change and the worker tells Stripe.
 *
 * WHO MAY. Buying needs the owner or an admin of the company; their role in a
 * mailbox does not matter. What raises a bill (another plan, taking a
 * cancellation back) needs the payer, who must still be one of them: nobody
 * spends on a colleague's card. Ending it is open to any admin and to the
 * payer whatever their role is now: leaving is never blocked. On a plan paid
 * per person only they can let in somebody new.
 *
 * WHAT IS TRUE. Stripe is. An event only says "look again": every change here
 * is written from a fresh read of Stripe, one company at a time, so events may
 * come late, twice or in any order.
 */
export * from "./config";
export * from "./stripe";
export * from "./signature";
export * from "./store";
export * from "./sync";
export * from "./events";
export * from "./endings";
export * from "./seats";
export * from "./limits";
export * from "./purchase";
export * from "./change";
