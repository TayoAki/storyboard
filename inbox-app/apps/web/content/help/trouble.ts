import type { Article } from "./types";

export const TROUBLE: Article[] = [
  {
    slug: "rule-did-not-match", title: "A rule missed an email, or caught the wrong one", topic: "trouble",
    summary: "Explain an email walks through every rule in order and says why each did or did not match.",
    words: "not working wrong rule ignored skipped why missed mistake debug",
    screens: [{ href: "/rules/explain", label: "Explain an email" }, { href: "/rules/order", label: "Order and overlap" }],
    body: `
Open [Explain an email](/rules/explain) and pick the email. You see each rule in order and why it matched or did not.

## Why a rule misses

- **A rule above it took the email.** Move yours up, or let the upper one pass email on. See [When an email fits several rules](/help/rule-order).
- **The rule or its set was off.** Check both switches.
- **All conditions must be true, and one is not.** Look at “How should these combine?” in the rule.
- **The word is not there.** Subjects are matched as they are written. “Rechnung” is not “invoice”.
- **The email came before the rule.** Rules act on new email. Use the [test lab](/help/test-your-rules) for older ones.
- **The AI said no,** or the daily AI budget was used up.

## Why it catches too much

- A word matches inside longer words, and in emails you did not think of. Add an exception.
- The AI’s description is too wide. Say what does **not** belong.

## Put it right

Undo the action in [Activity](/). If it is about one sender, add an “always match” or “never match” [pattern](/help/learned-patterns).
`,
    related: ["conditions", "rule-order", "learned-patterns"],
  },
  {
    slug: "email-not-handled", title: "Nothing happens to new email", topic: "trouble",
    summary: "Check that the mail worker is running, that the mailbox is connected, and that a rule covers the email.",
    words: "stuck slow not processed worker stopped connection waiting delay broken",
    screens: [{ href: "/settings?tab=mailbox", label: "Mailbox connection" }, { href: "/activity", label: "Activity" }],
    body: `
## Is the email in Activity?

**Yes, with “No rule matched”.** The app saw it, and no rule fits. See [A rule missed an email](/help/rule-did-not-match).

**No, it is not there.** Go on below.

## Is the mail worker running?

Open [Mailbox connection](/settings?tab=mailbox). If email is waiting and the worker shows “Not taking jobs”, it has stopped. Ask whoever runs the installation to start it. Email that arrived in the meantime is handled then.

If nothing is waiting, the check cannot tell whether the worker is running.

## Is the mailbox connected?

Look at [Mailboxes](/accounts). “Connected, but new mail is not arriving” means the service in between did not agree to report new email. Connect it again. For some connections new email is fetched every few minutes, so wait a little.

## Did you send it yourself?

Rules look only at email you receive.
`,
    related: ["rule-did-not-match", "when-something-fails", "connect-gmail"],
  },
  {
    slug: "when-something-fails", title: "When an action fails", topic: "trouble",
    summary: "Failures lists what went wrong and says whether it is safe to try again.",
    words: "error failed retry stuck sent twice duplicate dead job problem",
    screens: [{ href: "/failures", label: "Failures" }],
    body: `
The app tries again by itself a few times, waiting longer each time. What still does not work is listed on the [Failures](/failures) screen, with the error and what is safe to do.

## Labels, filing and drafts

Trying again is safe. Press the button to retry.

## An email that may have been sent

If the app was interrupted while sending, it cannot know whether the email left. It never sends it again by itself.

1. Look in your **Sent** folder.
2. If it is there, press “I checked, it was sent”.
3. If it is not, press “I checked, it was not sent: send it”.

Take care with the second one. If the email did go out, the person gets it twice.

## The same error again and again

- An error that names the model points to the AI service or its key.
- An error that names Composio points to the mail connection.

Both are for whoever runs the installation. Give them the time and the error text.
`,
    related: ["email-not-handled", "activity-and-undo", "write-and-send"],
  },
  {
    slug: "words-we-use", title: "What the words mean", topic: "trouble",
    summary: "Short meanings for the words you meet in the app, from “archive” to “token”.",
    words: "glossary dictionary meaning definition terms jargon explain vocabulary",
    screens: [],
    body: `
- **Activity.** The record of every email the app looked at.
- **Archive.** Move an email out of the inbox. It stays in your mailbox and in search.
- **Category.** A group you put senders in, such as Customers.
- **Channel.** Your own Slack address or Telegram bot, where the app can tell you things.
- **Cold email.** An unasked-for sales email from a stranger.
- **Digest.** An email to yourself that sums things up.
- **Dry run.** A rehearsal. It shows what rules would do and changes nothing.
- **Fact.** A short truth about your business that a draft may state.
- **Fixed condition.** Something that is plainly so or not, like the sender’s address. No AI needed.
- **Label.** A tag on an email. One email can have several.
- **Learned pattern.** A shortcut that makes a rule always or never match a sender.
- **Practice mailbox.** A fake mailbox inside the app, also called the sandbox or test mailbox.
- **Review queue.** Where things wait for your yes or no.
- **Rule set.** Rules you switch on and off together.
- **Token.** The unit AI services count text in. Roughly three quarters of a word.
- **Trust level.** How much a rule may do without asking.
- **Worker.** The program in the background that handles your email.
`,
    related: ["guided-setup", "create-a-rule"],
  },
];
