import type { Article } from "./types";

export const TIDY: Article[] = [
  {
    slug: "unsubscribe-and-stop-senders", title: "Stop email from a sender", topic: "tidy",
    summary: "Open their unsubscribe page, or have their new email skip your inbox. Either can be reversed.",
    words: "unsubscribe block newsletter spam sender stop mute bulk archive marketing",
    screens: [{ href: "/senders", label: "Bulk unsubscribe" }],
    body: `
[Bulk unsubscribe](/senders) lists everyone whose email the app has handled. It opens on “Worth a look”: those who write often and whose email mostly gets archived. Decide one after the other with the buttons, or with the keys shown above the list.

## Unsubscribe

Press “Unsubscribe”. Their page opens in a new tab, where you finish. Here they are marked as done, and what they already sent is archived unless you untick that. “Undo” reverses both, but not what you did on their page.

The app never opens the page by itself. An email could otherwise make it visit any page.

## “Stop seeing them”

Use this when there is no link, or they keep writing. New emails get the label “Unsubscribed” and go to the archive. Nothing is deleted. You can stop up to 500 senders. “See them again” reverses it.

## Clear what is already there

“Archive their emails” takes everything from that sender that this app has handled out of your inbox. The run appears under the list with one Undo.
`,
    related: ["sender-categories", "clean-up-old-mail", "digests"],
  },
  {
    slug: "sender-categories", title: "Sort senders into categories", topic: "tidy",
    summary: "Group people and companies into customers, suppliers and so on, and let rules act on a whole group.",
    words: "category group customers suppliers sort classify ai people",
    screens: [{ href: "/categories", label: "Categories" }, { href: "/categories/suggestions", label: "Suggestions" }],
    body: `
You start with nine categories, such as Customers, Suppliers and Newsletters. Rename, merge or delete them, or add your own. A line about who belongs in each helps the AI.

## Put senders in

- By hand, on the [Bulk unsubscribe](/senders) screen.
- With a rule, using “Set the sender’s category”.
- With the AI: press “Sort them” on the [Categories](/categories) screen. One run looks at up to 500 senders. To have new senders sorted as they appear, tick “Sort new senders by themselves”.

Your own choice always wins over a rule, and a rule wins over the AI. When the AI is unsure, it asks you under Suggestions.

## Use them in rules

In a rule, open “More conditions” and choose the category. For example: star everything from Customers.

## What the AI sees

A sender’s name, address and up to five recent subjects. Never the emails themselves.
`,
    related: ["conditions", "unsubscribe-and-stop-senders", "what-the-ai-sees"],
  },
  {
    slug: "cold-email", title: "Filter sales email from strangers", topic: "tidy",
    summary: "Turn on the cold email filter, choose what it does, and correct it with one press.",
    words: "cold outreach sales pitch spam stranger filter blocker unsolicited",
    screens: [{ href: "/cold-email", label: "Cold email" }, { href: "/cold-email/allowed", label: "Never judged" }],
    body: `
The filter is off until you turn it on, in the setup or with “Look for cold emails” on the [Cold email](/cold-email) screen. Email it is sure about does not appear under Replies.

## Choose what happens

- “Only label” leaves the email in your inbox. A good way to begin.
- “Label and archive” takes it out of the inbox. Nothing is deleted.
- “Ask me each time” puts each one in the review queue.

## Who is never judged

People you have written to, others at a company you have written to, senders you kept or put in a category, the senders of your lead rules, your own colleagues, mailing lists and automatic mail. No AI is used for them.

## Correct it

Press “Not cold” on a result. What the filter did to that sender’s email is undone, and they are never judged again. If it missed one, mark it as cold.

A stranger asking to work with you can look like a stranger selling to you. Check the results from time to time.
`,
    related: ["unsubscribe-and-stop-senders", "review-queue", "ai-confidence"],
  },
  {
    slug: "clean-up-old-mail", title: "Clear old email in bulk", topic: "tidy",
    summary: "Choose what counts as old, look at the preview, then archive it all. One press puts everything back.",
    words: "cleanup bulk archive old mass inbox zero delete storage thousands",
    screens: [{ href: "/cleanup", label: "Clean up" }, { href: "/cleanup/new", label: "New cleanup" }],
    body: `
1. Open [Clean up](/cleanup) and pick a suggestion, such as “Old newsletters”, or start a new cleanup.
2. Adjust the conditions. Starred conversations and ones you replied to are left alone unless you untick that.
3. Press “Preview” and look at what it found. Nothing has changed yet.
4. Choose to archive, archive with a label, or mark as read. Then start the run.

You can leave the page while it works. Pause or cancel it there. **Undo** puts every conversation back as it was.

## Limits

- A preview looks at your 10,000 most recent conversations.
- One run changes up to 2,000, oldest first. Preview again for the rest.
- Anything with email from the last 7 days is never touched. You can shorten this to 1 day, but not switch it off.
- A preview is good for 24 hours.

## Do it regularly

Save the cleanup and choose “Every week (Mondays)” or “Every month (on the 1st)”. If a run would touch far more than the last one, it is held until you have looked.

## Will it free up space?

No. Archived email still counts toward your mail storage. The app cannot delete email.
`,
    related: ["unsubscribe-and-stop-senders", "activity-and-undo", "mail-labels"],
  },
  {
    slug: "digests", title: "Get a summary by email", topic: "tidy",
    summary: "A digest is an email to yourself about what was handled, what is waiting and what you saved for later.",
    words: "daily summary weekly digest newsletter roundup report morning email schedule",
    screens: [{ href: "/digest", label: "Digests" }],
    body: `
1. Open [Digests](/digest) and press “New digest”.
2. Choose the days, the time and the rules it reports on.
3. Tick what it contains, such as “Handled for you” or “Waiting for your approval”.
4. Press “Send one now” to see it, then switch it on.

A new digest starts switched off. You can have up to 10. A digest goes only to your own address.

## Collect emails for it

Give a rule the action “Add it to your digest”. Those emails leave the inbox and are listed under “Saved for this digest”. You can take one out until the digest is sent.

## If nothing arrives

- Is it switched on? The page shows when the next one is due.
- A day with nothing to report is skipped, unless you tick “Send it even when there is nothing to report”.
- The time follows the digest’s own time zone, which starts as the one in [Settings](/settings).

The digest is put together from the app’s records, without AI.
`,
    related: ["actions", "notifications", "insights-and-usage"],
  },
];
