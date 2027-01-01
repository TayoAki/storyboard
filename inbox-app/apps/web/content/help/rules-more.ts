import type { Article } from "./types";

/** The rest of the "Rules" topic: waiting, sets, templates, testing and learning. */
export const MORE_RULES: Article[] = [
  {
    slug: "connect-apps", title: "Connect the apps you work with", topic: "rules",
    summary: "Connect Slack, a CRM, sheets, a calendar or any other app in the list. The assistant and your rules can then use it.",
    words: "integration integrations apps connect composio slack hubspot notion salesforce sheets crm oauth key",
    screens: [{ href: "/apps", label: "Apps" }, { href: "/tools/calls", label: "Calls" }],
    body: `
Open [Apps](/apps), search for the service, and press “Connect”. Most ask you to sign in on their own page. Some want a key from their settings. A few need nothing. Your password and your keys go to Composio, the service that makes the connection, and never to this app.

Some services only let in apps that are registered with them. Those say “Needs setting up”. Whoever runs this app can do that once for everyone.

## Use it with the assistant

Ask in your own words, for example to post something to the sales channel, or whether a person is in your CRM. When something would be changed, you get a card with every value that would be sent. Nothing happens until you press its button.

The assistant may look things up without asking each time where “Let the assistant look things up here” is on. You find it on the app’s page. Everything it looked up is in the [list of calls](/tools/calls).

## Use it in a rule

On the app’s page, open one of the things it can do and make a step from it. Then choose that step in a rule. Each time the rule fits, the call waits for your approval.

## Stop

“Pause” keeps the sign-in but uses nothing. “Disconnect” gives the access back to the service and deletes the steps made with it.
`,
    related: ["connections-and-keys", "delayed-actions"],
  },
  {
    slug: "delayed-actions", title: "Actions that wait", topic: "rules",
    summary: "See everything your rules will do later, and cancel it, move it or run it now.",
    words: "scheduled delay later calendar cancel postpone wait after days",
    screens: [{ href: "/scheduled", label: "Scheduled" }, { href: "/scheduled/calendar", label: "Calendar" }],
    body: `
A rule can wait before it acts, for example to archive something after 2 days unless you reply. Until then it is listed on the [Scheduled](/scheduled) screen.

## Change your mind

Select one or more, then run them now, change the time, or cancel. A cancelled action does not run, and the email stays as it is.

## What cancels an action by itself

You choose this in the rule: “I replied to it”, “I starred it”, “I read it”. The app checks your mailbox just before the action runs. If it cannot check, the action does not run.

## Approval and waiting

If an action also needs your approval, the wait starts when you approve it.

The **History** tab shows what ran, what was cancelled and why.
`,
    related: ["actions", "review-queue", "activity-and-undo"],
  },
  {
    slug: "rule-sets", title: "Switch several rules on and off together", topic: "rules",
    summary: "Group rules into a set, such as one for your holiday. A set can follow dates, weekdays and hours.",
    words: "holiday vacation schedule group weekend office hours season",
    screens: [{ href: "/rules/sets", label: "Rule sets" }],
    body: `
1. Open [Rule sets](/rules/sets) and press “New set”.
2. Name it and choose its rules. A rule can be in one set at a time.
3. Leave it on “Whenever the set is on”, or choose “Only at certain times” and pick dates, days of the week or hours.
4. Press “Create set”.

While a set is off, none of its rules match any email, whatever their own switch says. A rule that is switched off itself stays off, even when its set is on.

Hours can run past midnight. An end that is earlier than the start means the next morning. Times are in your own time zone, which you set in [Settings](/settings).

## Delete a set

The rules are not deleted. Each one then works whenever its own switch is on.

The app has no out-of-office answer. For that, use your mail program.
`,
    related: ["rule-order", "rule-history", "settings"],
  },
  {
    slug: "rule-templates", title: "Start from a template", topic: "rules",
    summary: "Ready-made rules for receipts, newsletters, security alerts and more. Add one with a click, then change it.",
    words: "starter examples gallery ready-made preset library",
    screens: [{ href: "/templates", label: "Rule templates" }],
    body: `
Open [Rule templates](/templates). Each card says what the rule looks for, what it does, and whether it uses the AI. You can also see an email it would catch.

Press “Add rule”. It goes to the bottom of your list. Edit it like any other.

## What templates may do

Templates only label, star, archive, mark as read or write a draft. All of that can be undone. The exception is “Website leads”, which can email a new enquiry. It does so only after you enter the sender you trust and the exact text to send.

## Good to know

Most templates look for words in the subject, in English, Spanish, German and French. A word such as “invoice” also catches emails that only mention one. For other languages add your own words, or describe the emails to the AI instead.
`,
    related: ["create-a-rule", "conditions", "answer-website-leads"],
  },
  {
    slug: "describe-a-rule", title: "Describe a rule in your own words", topic: "rules",
    summary: "Write one sentence and get a rule to check. Nothing is created until you accept it.",
    words: "assistant plain english ai chat ask natural language propose",
    screens: [{ href: "/rules/new", label: "New rule" }, { href: "/assistant", label: "Chat" }],
    body: `
1. Press “Add rule” on the [Rules](/rules) screen.
2. Say which emails and what should happen, such as “Star anything from my accountant”.
3. Press “Create rule”. You get a proposal first.
4. Read the proposal, above all the parts it was unsure about. “Edit details” shows every field.
5. Accept it, say what should be different, or throw it away.
6. Press “Try it on recent mail” to see what it would have caught.

Name real addresses when you mean one sender. If you leave one out, the assistant asks you to add it.

## Ask about what happened

[Chat](/assistant) answers questions, such as why an email was archived. It can look things up in your mail and in the apps you connected, and suggest changes. Each change is a card, and nothing happens until you press its button. Your chats are kept under “Earlier chats”, and only you can see them.

## Limits

A mailbox can make 200 requests a day. The assistant needs an AI service to be set up. In our test it turned 27 of 27 requests into the right rule, and 25 of 27 the time before, so do read the proposal.
`,
    related: ["create-a-rule", "test-your-rules", "what-the-ai-sees"],
  },
  {
    slug: "test-your-rules", title: "Test rules without changing anything", topic: "rules",
    summary: "The Test tab shows what your rules would do with recent email, or with one you type.",
    words: "dry run lab simulate preview try backfill old email past apply existing",
    screens: [{ href: "/lab", label: "Test rules" }],
    body: `
## Test one of your emails

Open [Test](/lab) and press “Test” beside an email. You see which rule fits, and what it would do. Switch on “Really do it” to let the rules act on the ones you pick.

## Test many at once

1. Press “Test many”.
2. Choose how many recent emails, from 10 to 200.
3. Test all rules that are on, or just one. Testing one works even if it is switched off.
4. Press “Start dry run”.

Open any email in the results to see which rule matched, why, and what would have run, waited or been left out. Your mailbox is not touched.

## Test an email you make up

Press “Write one”, then pick an example or type your own. Untick the box about authentication to see what a forged sender would get.

## Then apply it

If a run over all your rules looks right, you can apply it to the emails in it that nothing has handled yet. The app tells you how many would send email before you confirm. Applying is real. What can be undone can still be undone.

## AI use

A dry run asks the AI just as real email does, and it counts toward your daily budget. The result shows how much was used.
`,
    related: ["rule-did-not-match", "trust-levels", "insights-and-usage"],
  },
  {
    slug: "learned-patterns", title: "Shortcuts for senders a rule already knows", topic: "rules",
    summary: "Tell a rule to always or never match a sender. It then stops asking the AI about them.",
    words: "learned pattern always never match sender shortcut suggestion teach",
    screens: [{ href: "/rules", label: "Rules" }],
    body: `
Open a rule and choose the “Learned patterns” tab.

- **Always match.** Email from that sender, or with those words in the subject, goes to this rule at once, without the AI.
- **Never match.** The rule leaves that sender alone, whatever the AI thinks.

After the AI has matched a sender several times and you left it that way, the app suggests a pattern. If you rejected or undid it, the app suggests the opposite. Nothing changes until you accept.

## Take care with rules that send

If a rule may send on its own, an “always match” pattern counts as your decision. Its fixed reply or forward then goes out for that sender without asking. The email to a new website enquiry is the exception: it still waits.
`,
    related: ["learn-from-corrections", "trust-levels", "insights-and-usage"],
  },
  {
    slug: "learn-from-corrections", title: "Let the app learn when you correct it", topic: "rules",
    summary: "When you relabel or move email in your own mail program, the app can notice and suggest a better rule.",
    words: "learning watch correct mistakes gmail label moved back automatic teach",
    screens: [{ href: "/learning", label: "Learning" }, { href: "/learning/settings", label: "Learning settings" }],
    body: `
This is off until you press “Start watching” on the [Learning](/learning) screen.

## What it notices

- You take off a label a rule added, or move the email back to the inbox: the rule was wrong about this sender. It is suggested after 2 conversations.
- You add a rule’s label to an email the rule missed: it should have matched. It is suggested after 3 conversations.

It looks at labels, archiving and spam. It does not look at reading, starring or deleting. The app recognises its own changes and does not learn from them.

## You decide

Suggestions wait on the Learning screen. Accept one or dismiss it. You can also let the app apply them by itself, and undo each one. It never adds a sender by itself to a rule that can send email.

## If another app tidies your mail

Another app’s changes look the same as yours. If one adds or removes your rules’ labels, turn this off.

The app keeps what it noticed for 90 days: the sender, the subject and what changed.
`,
    related: ["learned-patterns", "rule-did-not-match", "what-is-stored"],
  },
  {
    slug: "rule-history", title: "See, reverse and restore changes to a rule", topic: "rules",
    summary: "Every version of a rule is kept. Bring back an old one, or a rule you deleted.",
    words: "undo change version restore deleted rule bring back previous who changed",
    screens: [{ href: "/rules/deleted", label: "Deleted rules" }, { href: "/rules", label: "Rules" }],
    body: `
## Older versions

Open the menu beside a rule and choose “History”. You see who changed what, newest first. Open a version to compare it, and press “Bring back this version” to use it again. The rule keeps its place in the list.

## Deleted rules

[Deleted rules](/rules/deleted) keeps the rules you removed. A rule comes back at its old place, with its learned patterns, and switched off so that you can look at it first.

Changing or deleting a rule does not touch emails it already handled. To reverse those, use [Activity](/help/activity-and-undo).
`,
    related: ["create-a-rule", "activity-and-undo"],
  },
  {
    slug: "answer-website-leads", title: "Reply to website enquiries automatically", topic: "rules",
    summary: "When your form tool reports a new enquiry, the app can email that person your own text, within strict limits.",
    words: "lead form contact enquiry inquiry customer auto reply response template daily cap",
    screens: [{ href: "/rules/new?by=form", label: "New rule" }, { href: "/templates", label: "Rule templates" }],
    body: `
Your form tool must send you an email for each enquiry, with the person’s address in it.

1. Press “New rule” and choose “Email new leads”.
2. Under “Trusted senders”, enter the address your form sends from. Copy it from the last notification you received.
3. Write the subject and text. {{first_name}}, {{name}} and {{company}} are filled in from the form.
4. Look at the preview with and without a name.
5. Set the daily limit.
6. Choose the trust level. Only the highest one sends without asking.

## When it sends by itself

The notification must come from the trusted sender and be genuine, the person must not have been emailed before, and the daily limit must not be reached. Otherwise it waits in the [review queue](/review).

## Enquiries in other email

You can describe them, and the AI will look. That includes people who write to you directly. Those always wait for your approval.

## Write it for a stranger

Anyone can type any address into a form, so your reply may reach someone who never wrote to you. Leave out prices and private links. Text from the form is cut to one short line, and links are removed.

It sends one first reply, not a series.
`,
    related: ["trust-levels", "practice-mailbox", "reply-tracking"],
  },
];
