import type { Article } from "./types";

export const START: Article[] = [
  {
    slug: "guided-setup", title: "Set up in a minute", topic: "start",
    summary: "Choose what to have handled, see it on the mail you already have, and press once to do it.",
    words: "begin onboarding start first install tour",
    screens: [{ href: "/onboarding", label: "Guided setup" }],
    body: `
Adding a mailbox opens the setup. Later you find it under “More”, as **Guided setup**. You can skip it, or leave and carry on later.

1. **Choose.** Six starter rules are ticked. Untick what you do not want and press “Turn on”. They label, archive, star and write drafts. None can send.
2. **Try on your mail.** The app checks your 50 newest emails and shows what would happen. Nothing has changed yet. Press the green button to have them handled, or start with new mail only.
3. **Done.** Go to [Today](/).

The setup also adds tabs to your inbox for what needs a reply, newsletters and receipts.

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

On the [Mail](/mail) screen, “Fill with sample mail” adds 300 invented conversations. On [Clean up](/cleanup), “Fill with old mail” adds a few thousand older ones. Rules do not run on either.
`,
    related: ["guided-setup", "test-your-rules", "connect-gmail"],
  },
  {
    slug: "connect-gmail", title: "Connect a Gmail account", topic: "start",
    summary: "Gmail connects through a separate service called Composio. This has not been tried on a live mailbox yet.",
    words: "google real mailbox composio link account outlook imap microsoft",
    screens: [{ href: "/accounts", label: "Mailboxes" }],
    body: `
**Read this first.** The connection is written from Composio’s documentation and tested against a stand-in. Nobody has run it on a real mailbox yet. Start with rules set to “Ask me first”.

## Connect

1. Open [Mailboxes](/accounts).
2. Look for “Gmail, through Composio”. If it is not there, this installation has no key for Composio.
3. Follow the link. Google asks you to approve access. The screen shows Composio’s name, not this app’s.
4. You come back to Mailboxes, and the account is in the list.

## What this means for your email

- Your email passes through Composio, and Composio holds the access.
- The app never asks for your Gmail password.
- The full text of your emails is not stored in the app.

## Disconnect

Press “Remove” beside the mailbox and type its address. The app deletes what it stored for it and asks Composio to end the access. Your real mailbox keeps all its email. You can also remove Composio in your Google account.

## Other mail services

There is no connection for Outlook, Microsoft 365 or any other mail service. [Connected tools](/tools) are something else: they let a rule use a service that is not about mail.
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

Settings belong to the mailbox you are in. Changes apply to emails that arrive after you save.
`,
    related: ["ai-confidence", "what-is-stored", "notifications"],
  },
];
