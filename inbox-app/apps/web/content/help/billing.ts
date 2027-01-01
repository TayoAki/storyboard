import type { Article } from "./types";

/** Plans, limits and paying. Written so that it is true with and without plans on sale. */
export const BILLING: Article[] = [
  {
    slug: "plans-and-billing", title: "Plans, limits and paying", topic: "numbers",
    summary: "See which plan your company has, what happens at a limit, and how to buy, change or cancel.",
    words: "billing price invoice receipt subscription upgrade cancel refund card payment stripe tax coupon limit quota",
    screens: [{ href: "/billing", label: "Plan and billing" }, { href: "/billing/usage", label: "What is used" }],
    body: `
[Plan and billing](/billing) shows the plan of your company, which counts for all its mailboxes. If it reads “Self-hosted”, no plans are sold on this installation: nothing is limited, and there is nothing to pay. The rest of this page is then not for you.

## Who pays

A plan belongs to your [company](/help/your-company). Its owner or an admin buys it, and that person pays. Only they can change it. Any admin can cancel it.

Some plans are paid per person. Then everybody who works in one of the company’s mailboxes counts, and brings a number of mailboxes that are included. The bill follows by itself when somebody joins or leaves. Stripe works out the days and puts the difference on the next invoice.

A plan can begin with free days. Nothing is charged if you cancel before they are over.

You pay on a page of Stripe. This app never sees your card.

## At a limit

[What is used](/billing/usage) shows each limit. From four fifths on, a number appears beside “Plan and billing” in the menu.

- No mail is lost, and what you set up keeps working.
- New people, mailboxes, apps, API keys or webhooks have to wait until there is room.
- Emails that need the AI are left untouched and marked as not checked. Rules with fixed conditions keep working.
- The assistant stops answering until the month is over.
- Undo, rejecting, your data as a file, leaving and closing your account always work.

## What a plan leaves out

A plan can come without some features, such as meeting notes or digests. Their screens then say so at the top. What you made with them stays, and can be read and deleted.

## When a payment does not go through

The plan stays for 14 days while Stripe tries again. After that the limits of the plan without payment apply, until it is paid. Nothing is deleted.

## Changing and cancelling

Before you change the plan, the app shows what it costs now. After cancelling, the plan stays until the time you paid for is over. Until then you can press “Keep the plan”.

If you leave the company, hand it over or close your account, your plan is cancelled for you. Removing a mailbox does not end the plan.
`,
    related: ["your-company", "insights-and-usage", "close-your-account"],
  },
  {
    slug: "your-company", title: "Your company, its people and mailboxes", topic: "start",
    summary: "Invite colleagues who bring their own mailboxes, decide who runs the company, and keep everything on one plan.",
    words: "company organisation organization workspace team seats users invite colleague admin owner business",
    screens: [{ href: "/company", label: "Company" }, { href: "/company/people", label: "People" }, { href: "/company/mailboxes", label: "Mailboxes" }],
    body: `
A [company](/company) owns mailboxes and has people. Its plan pays for all of them. You got one with your first mailbox. Rename it under [Settings](/company/settings).

## Who sees what

Being in the company opens nobody’s mail. Each mailbox has its own people, and only they can read it. The owner of the company sees that a mailbox exists, whose it is and how much it uses, and no email in it.

## Invite a colleague

Press “Invite someone” on [People](/company/people). You get a link to pass on. They join, add their own mailbox, and work in it alone.

To share one mailbox, such as an address for sales, invite people on its [Team](/team) screen instead. They are in the company then too.

## Roles

- The owner does everything an admin does, decides who is an admin, and can hand the company over.
- Admins invite and remove people, and look after the plan and the bill.
- Members work in their mailboxes.

## When somebody leaves

“Remove” takes them out of the company and all its mailboxes at once. If a mailbox is theirs, they hand it over or remove it first, so that no mail is lost on the way.

## More than one company

Under [Settings](/company/settings) you can start another one, with its own people and plan. You then choose on the [Company](/company) screen which one you are looking at.
`,
    related: ["plans-and-billing", "several-mailboxes"],
  },
];
