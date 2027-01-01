import type { Article } from "./types";

export const START: Article[] = [
  {
    slug: "guided-setup", title: "Set up in two minutes", topic: "start",
    summary: "One question per screen: what you do, how your mail is organised, and whether to write drafts. Then your own mail, sorted.",
    words: "begin onboarding start first install tour categories labels organise organize",
    screens: [{ href: "/onboarding", label: "Guided setup" }],
    body: `
Adding a mailbox opens the setup. Later you find it in [Settings](/settings), under “All pages”. You can press “Skip setup” at any time, or leave and carry on later.

1. **What the app does.** A few short scenes. Press “Continue” to go past them.
2. **Mail you never read.** If there are senders you hardly open, they are ticked. One press unsubscribes you from them, and “Not now” leaves them alone.
3. **What you do.** This only decides which extra categories are suggested.
4. **How your inbox is organised.** Each kind of email has a list beside it. “Label” adds a label, “Label & archive” also takes it out of the inbox, and “Do nothing” leaves it alone. On a wide window, the inbox at the right follows your choices.
5. **Drafts.** Say yes, and an answer waits in your drafts when somebody needs one. Nothing is sent.
6. **Your own mail.** The app checks your 50 newest emails and shows where each would go. Nothing has changed yet. Press the green button to have them sorted, or choose “Only new mail from now on”.

The setup also adds tabs to your inbox for what needs a reply, newsletters and receipts.

## Change your mind

Open the setup again. It shows what each category does now, and your new answers replace the old ones. Anything else you changed on a rule stays as it is. Emails that were already sorted can be put back from [Activity](/activity).

## If nothing happens

A separate program, the mail worker, handles email. When the setup says it is still waiting to start, ask whoever runs the installation to start it. See [Nothing happens to new email](/help/email-not-handled).
`,
    related: ["practice-mailbox", "create-a-rule", "rule-templates"],
  },
  {
    slug: "practice-mailbox", title: "Try things in the practice mailbox", topic: "start",
    summary: "A fake mailbox inside the app. Deliver test emails to it and see your rules work, with no risk.",
    words: "sandbox test fake demo safe sample trial",
    screens: [{ href: "/sandbox", label: "Sandbox inbox" }, { href: "/accounts", label: "Mailboxes" }],
    body: `
The practice mailbox lives in the app’s own database. Rules treat it like a real one. An email it “sends” goes nowhere.

## Add one

Open [Mailboxes](/accounts) and press “Add test mailbox”. Any address will do, since it is only a name. If you do not see the button, whoever runs this installation has turned practice mailboxes off.

## Deliver an email

1. Switch to the practice mailbox in the menu at the bottom of the sidebar.
2. Open **Sandbox inbox**. It appears only for a practice mailbox.
3. Pick an example, such as “Receipt” or “Injection attempt”, or write your own.
4. Press “Deliver test email”, then look in [Activity](/).

Untick “Sender passes authentication” to see how a rule treats a forged sender.

## Get a full mailbox

On the [Mail](/mail) screen, “Fill with sample mail” adds 300 invented conversations. On [Clean up by condition](/cleanup/conditions), “Fill with old mail” adds a few thousand older ones. Rules do not run on either.
`,
    related: ["guided-setup", "test-your-rules", "connect-gmail"],
  },
  {
    slug: "connect-gmail", title: "Connect Gmail or Outlook", topic: "start",
    summary: "A real mailbox connects through a separate service called Composio.",
    words: "google real mailbox composio link account outlook microsoft 365 office exchange hotmail imap",
    screens: [{ href: "/accounts", label: "Mailboxes" }],
    body: `
Start with rules set to “Ask me first”. You see what they would do, and say yes or no.

## Connect

1. Open [Mailboxes](/accounts).
2. Press “Connect Gmail” or “Connect Outlook”. If neither is there, this installation has no key for Composio.
3. Google or Microsoft asks you to approve access. The screen shows Composio’s name, not this app’s.
4. You come back to Mailboxes, and the account is in the list.

If your company runs your mailbox, its administrator may have to allow Composio first.

## What this means for your email

- Your email passes through Composio, and Composio holds the access.
- The app never asks for your mailbox password.
- The full text of your emails is not stored in the app.

## What is different in Outlook

- A label is an Outlook category. You see it on the email in Outlook too.
- Archiving moves the email to your Archive folder. A star is Outlook’s flag.
- The app does not learn from emails you sort in Outlook itself, because Outlook does not say who moved what. It does learn from what you do here.
- Mail in your own folders counts as archived.

## Disconnect

Press “Remove” beside the mailbox and type its address. The app deletes what it stored for it and asks Composio to end the access. Your real mailbox keeps all its email. You can also remove Composio in your Google or Microsoft account.

## Other mail services

There is no connection for other mail services, such as Yahoo or iCloud. [Apps](/apps) are something else: they let your rules and the assistant use services that are not about mail.
`,
    related: ["trust-levels", "what-is-stored", "several-mailboxes"],
  },
  {
    slug: "sign-in-and-devices", title: "Signing in, and signing out everywhere", topic: "start",
    summary: "You sign in with Google. The app shows every browser you are signed in with, and can end any of them.",
    words: "login password session logout lost phone computer security two-factor 2fa",
    screens: [{ href: "/accounts/sessions", label: "Signed-in devices" }],
    body: `
The app has no passwords. With **Continue with Google** it asks Google only who you are, not for your mail. You connect a mailbox afterwards.

A sign-in lasts until you have not used it for 30 days, and never more than 90 days.

## See where you are signed in

Open [Signed-in devices](/accounts/sessions). Each row is one browser. “Last used” is updated about every ten minutes.

## Sign out

- Press “Sign out this device” beside one you do not recognise.
- “Sign out everywhere” ends all of them, including the one you are using.
- To leave only this browser, use “Sign out” in the menu at the bottom of the sidebar.

## Good to know

You can have the app ask for a code as well: see [two-step sign-in](/help/two-step-sign-in). Protect your Google account in the same way. If you see “Development sign-in” on a server other people can reach, tell whoever runs it: anyone could sign in as anyone.
`,
    related: ["two-step-sign-in", "sign-in-history", "several-mailboxes"],
  },
  {
    slug: "several-mailboxes", title: "Use several mailboxes", topic: "start",
    summary: "Add as many as you need. Each has its own rules, activity and settings, and you work in one at a time.",
    words: "switch second account multiple default remove rename",
    screens: [{ href: "/accounts", label: "Mailboxes" }],
    body: `
Add a mailbox on the [Mailboxes](/accounts) screen. Give it a short name if two addresses look alike.

## Switch

Open the menu at the bottom of the sidebar and choose one. Everything you see then belongs to that mailbox. The **default** is the one you start in after signing in.

## What is separate

Rules, activity, categories, writing profile, digests, notifications and API keys belong to one mailbox. There is no way yet to share a rule between two of them, and no combined inbox.

## Remove one

Press “Remove” and type the address to confirm. Its rules, activity and settings are deleted here, and this cannot be undone. A real mailbox keeps all its email.
`,
    related: ["connect-gmail", "export-and-delete", "settings"],
  },
  {
    slug: "settings", title: "What you can set", topic: "start",
    summary: "Your name and time zone, how sure the AI must be, a daily budget, the AI models, and your data.",
    words: "preferences timezone name time zone configuration options",
    screens: [{ href: "/settings", label: "Settings" }],
    body: `
- **Account.** Your name, used only to greet you, and your time zone. The time zone decides when quiet hours, digests and rule sets start, and when the daily budget begins again.
- **Automation.** How sure the AI must be before it acts, and the most AI it may use in a day. See [How sure the AI must be](/help/ai-confidence).
- **AI model.** Which models choose rules and write drafts, and which service receives your email for it.
- **Mailbox connection.** Whether the database and the mail worker are doing their job.
- **Data and privacy.** What is stored, a download of it, and a way to delete it.
- **All pages.** Every page of the app. The menu shows only the ones used most; “Find any page” under “Tools” searches the rest.

Settings belong to the mailbox you are in. Changes apply to emails that arrive after you save.
`,
    related: ["ai-confidence", "what-is-stored", "notifications"],
  },
];
