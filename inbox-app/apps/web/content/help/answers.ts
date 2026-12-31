import type { Article } from "./types";

export const ANSWERS: Article[] = [
  {
    slug: "reply-tracking", title: "See who is waiting for you, and who you are waiting for", topic: "answers",
    summary: "Two lists that keep themselves up to date as emails come and go.",
    words: "needs reply waiting on them follow up awaiting overdue urgent snooze done",
    screens: [{ href: "/replies", label: "Replies" }, { href: "/replies/settings", label: "Reply tracking settings" }],
    body: `
## How the lists fill

When an email arrives, the AI decides whether the sender expects an answer from you. If so, it appears under “Needs my reply”, with a one-line reason. When you answer, it moves to “Waiting on them”. A short thank-you that asks nothing closes the conversation instead.

Newsletters and automatic mail are left out. If the app cannot check an email, it is listed to be safe and marked “Not checked”.

## Tidy the list

- Mark a conversation as done, or “Not needed”.
- “Snooze” hides it until a time you pick.
- “Not needed, and never track this sender” keeps someone off both lists.

## Write a follow-up

On the waiting list, press “Draft a follow-up”. The draft goes to your mailbox. Nothing is sent until you send it.

## Settings

Choose after how many days something counts as overdue, and who is never tracked, in [Reply tracking settings](/replies/settings).

## How well it does

In our test it noticed 55 of 56 emails that needed an answer. It also listed 28 of 167 that did not, so expect to close a few by hand.
`,
    related: ["reminders", "status-labels", "reply-drafts"],
  },
  {
    slug: "reminders", title: "Get reminded about late replies", topic: "answers",
    summary: "Conversations that have waited too long move to the top, and the app can tell you in Slack or Telegram.",
    words: "remind due nudge late follow up days forget",
    screens: [{ href: "/replies/reminders", label: "Reminders" }],
    body: `
1. Open [Reminders](/replies/reminders).
2. Switch on “Remind me about conversations that wait too long”.
3. Set the days for your own replies, and the days to wait for theirs, from 1 to 60.
4. If you like, choose a channel under “Also tell me in”. [Connect one first](/help/notifications).

Due conversations move to a “Due” group at the top of the lists.

You get one message for each wait, and one more when a snooze ends. Several at once come as one message.

The app does not email the other person. A follow-up is always a draft.
`,
    related: ["reply-tracking", "notifications"],
  },
  {
    slug: "status-labels", title: "Show reply status as labels in your mailbox", topic: "answers",
    summary: "Each tracked conversation can carry a label such as “Needs reply”, so you see it in your own mail program.",
    words: "gmail label status needs reply waiting done sync mailbox",
    screens: [{ href: "/replies/labels", label: "Status labels" }],
    body: `
1. Open [Status labels](/replies/labels).
2. Keep the names or choose your own. There is one for when you owe a reply, one for when you wait for theirs, and one for finished.
3. Press “Turn on”.

The label changes as the conversation does. A conversation carries one of them at a time.

## Your own labels are safe

The app keeps a list of the labels it added and removes only those. If you take one off, it stays off until the status changes.

## Turn it off

“Remove all and turn off” takes the app’s labels off your email again. Labels you put there yourself stay.
`,
    related: ["reply-tracking", "mail-labels"],
  },
  {
    slug: "reply-drafts", title: "Get reply drafts that sound like you", topic: "answers",
    summary: "Add “Draft a reply” to a rule, then tell the app how you write. Drafts are never sent for you.",
    words: "draft ai write tone voice signature greeting language profile style",
    screens: [{ href: "/drafting", label: "Writing profile" }, { href: "/drafting/playground", label: "Try a draft" }],
    body: `
## Get drafts

Create a rule and choose “Draft a reply”, or add the template “Questions that need a reply”. In “Guidance for the draft” you can say what this rule’s replies should do, such as “Offer a call next week”.

## Set your style

On the [Drafting](/drafting) screen, fill in what you call yourself, how you begin and sign off, the tone and the length. Under “Things you never say or promise”, list what must not be in a reply, such as delivery dates.

An email in one of your languages is answered in that language. Any other is answered in the first one on your list.

## Compare

“Try a draft” writes the same reply with and without your settings, side by side. You can do this 40 times a day.

## Always read it

A draft can go along with something the sender only claimed, such as a discount you never offered. Check prices, dates and promises. [How often this happens](/accuracy)

[Recent drafts](/drafting/history) shows which facts and saved replies each draft was given.

## Drafts you did not use

[Old AI drafts](/replies/drafts) finds drafts the app wrote and you never touched. Delete them there, or let the app do it once a day. The text is kept for 30 days in case you want it back.
`,
    related: ["facts-and-saved-replies", "learn-my-style", "attach-files"],
  },
  {
    slug: "facts-and-saved-replies", title: "Teach drafts your facts and standard answers", topic: "answers",
    summary: "Facts are short truths a reply may state. Saved replies are answers you write often.",
    words: "knowledge base opening hours prices policy snippet canned template answer faq",
    screens: [{ href: "/drafting/facts", label: "Facts" }, { href: "/drafting/replies", label: "Saved replies" }],
    body: `
## Facts

Add one fact at a time: a title in the words people use, such as “Opening hours”, and a short, exact text. Drafts are told to state prices, times and policies only from what is written here, in a saved reply or in the rule.

Tick “Do not share unless asked” for things you would rather not volunteer.

## Saved replies

Write the answer once. Say when it fits in one line, and add the words such an email would contain, in every language you get mail in. When an email is about the same thing, the draft starts from your words. The order in the list breaks ties: the higher one wins.

You can also insert a saved reply yourself while writing an email.

## What a draft is given

Only the few that fit the email, not your whole list. In our test, drafts used the right fact in 9 of 12 cases. If one keeps missing, use plainer words in its title.
`,
    related: ["reply-drafts", "learn-my-style", "write-and-send"],
  },
  {
    slug: "learn-my-style", title: "Let the app learn how you write", topic: "answers",
    summary: "It reads a few emails you sent, once, and writes a short description for you to check.",
    words: "style voice tone sent mail analyse learn privacy",
    screens: [{ href: "/drafting/style", label: "Learn my style" }],
    body: `
Nothing is read until you start it on [Learn my style](/drafting/style).

1. Tick the box to say you have read what happens.
2. Press “Read my sent mail”.
3. Read the description. Change or remove what is wrong.
4. Press “Use this”, or discard it.

## What is read

The app opens your 20 most recent sent conversations and takes up to 12 emails you wrote: the first 600 characters of each. Quoted text is left out. Addresses, links and long numbers are replaced with a marker.

Those excerpts go to the AI service once. The app does not save them. It keeps only the description, and no draft uses it until you accept it.

You can do this up to 5 times a day, and remove what was learned at any time.
`,
    related: ["reply-drafts", "what-the-ai-sees"],
  },
  {
    slug: "attach-files", title: "Attach a price list or form to drafts", topic: "answers",
    summary: "Keep files in the app and choose which rules put them on the replies they draft.",
    words: "attachment file pdf price list document library upload",
    screens: [{ href: "/files", label: "Files" }],
    body: `
1. Open [Files](/files) and press “Choose files”.
2. Open the file and choose rules under “Attach it to drafts from these rules”. Only rules that draft a reply are offered.
3. Save.

When one of those rules drafts a reply, the file is on it. You still read and send the draft yourself.

You can also choose the files inside the rule, with “Attach files to the draft”.

The AI and the emails you receive have no say in which file is attached.

## Limits

Up to 5 MB for each file, 100 files, 40 MB in all, and 5 files for each rule. Programs and scripts are refused.

If you delete a file here, drafts and emails that already carry it keep their copy.
`,
    related: ["reply-drafts", "write-and-send"],
  },
];
