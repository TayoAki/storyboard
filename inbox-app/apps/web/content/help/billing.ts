import type { Article } from "./types";

/** Plans, limits and paying. Written so that it is true with and without plans on sale. */
export const BILLING: Article[] = [
  {
    slug: "plans-and-billing", title: "Plans, limits and paying", topic: "numbers",
    summary: "See which plan a mailbox has, what happens at a limit, and how to buy, change or cancel.",
    words: "billing price invoice receipt subscription upgrade cancel refund card payment stripe tax coupon limit quota",
    screens: [{ href: "/billing", label: "Plan and billing" }, { href: "/billing/usage", label: "What is used" }],
    body: `
[Plan and billing](/billing) shows the plan of the mailbox you have open. If it reads “Self-hosted”, no plans are sold on this installation: nothing is limited, and there is nothing to pay. The rest of this page is then not for you.

## Who pays

A plan belongs to one mailbox and everyone who uses it. The owner or an admin buys it, and that person pays. Only they can change it. Any admin can cancel it.

You pay on a page of Stripe. This app never sees your card.

## At a limit

[What is used](/billing/usage) shows each limit. From four fifths on, a number appears beside “Plan and billing” in the menu.

- No mail is lost, and what you set up keeps working.
- New people, API keys or webhooks have to wait until there is room.
- Emails that need the AI are left untouched and marked as not checked. Rules with fixed conditions keep working.
- Undo, rejecting, your data as a file, leaving and closing your account always work.

## When a payment does not go through

The plan stays for 14 days while Stripe tries again. After that the limits of the plan without payment apply, until it is paid. Nothing is deleted.

## Changing and cancelling

Before you change the plan, the app shows what it costs now. After cancelling, the plan stays until the time you paid for is over. Until then you can press “Keep the plan”.

If you leave the team, hand the mailbox over or close your account, your plan is cancelled for you. If you remove the mailbox, it ends at once.
`,
    related: ["insights-and-usage", "close-your-account"],
  },
];
