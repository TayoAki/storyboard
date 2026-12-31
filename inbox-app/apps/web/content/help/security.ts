import type { Article } from "./types";

/** Articles about the person's own sign-in, their data and leaving. */
export const SECURITY: Article[] = [
  {
    slug: "two-step-sign-in", title: "Ask for a code when you sign in", topic: "start",
    summary: "Turn on two-step sign-in with any authenticator app. Recovery codes let you in without your phone.",
    words: "two-factor 2fa mfa otp totp authenticator code recovery lost phone security",
    screens: [{ href: "/security/account/two-step", label: "Two-step sign-in" }, { href: "/security/account/recovery-codes", label: "Recovery codes" }],
    body: `
1. Open [Two-step sign-in](/security/account/two-step) and scan the picture with an authenticator app. You can also type the key by hand.
2. Enter the six digits your app shows and press “Turn on two-step sign-in”.
3. Save the ten recovery codes. This is the only time they are shown.

Your other devices are signed out. From then on, every sign-in asks for a code. The app also asks for one before you turn this off, download your data, have old records removed or close your account.

## Without your phone

Choose “Use a recovery code” when you sign in. Each works once. “Make new codes” on [Recovery codes](/security/account/recovery-codes) replaces the old set.

If you lose the phone and the codes, the app has no other way to let you in.

## Too many wrong codes

After several wrong codes in a row, codes are refused for a while, and the wait gets longer each time. The attempts are listed on [Sign-ins](/security/account/sign-ins).

## If the screen says it is not available

Your key has to be stored encrypted. Whoever runs this installation has to set an encryption key first.
`,
    related: ["sign-in-and-devices", "sign-in-history", "security-check-up"],
  },
  {
    slug: "sign-in-history", title: "See who signed in, and what was done in your name", topic: "start",
    summary: "Sign-ins lists the last 12 months and points out new devices. A second list shows your own changes.",
    words: "history log audit device new unknown hacked suspicious activity",
    screens: [{ href: "/security/account/sign-ins", label: "Sign-ins" }, { href: "/security/account/log", label: "What you did" }],
    body: `
[Sign-ins](/security/account/sign-ins) shows each sign-in and each wrong code. A browser that was not used before is marked “New device”, and the app asks whether it was you.

- “That was me” stops the question.
- “Not me” signs that device out. Then change the password of the account you sign in with.

Private windows and cleared cookies look like a new device too. The question appears in the app only. No email is sent.

The app does not store IP addresses, so it cannot say where a sign-in came from.

## Your own changes

[What you did](/security/account/log) lists what was changed in your name: your account, teams, rules and mail. If a line is not yours, open [Signed-in devices](/accounts/sessions) and sign out everywhere.
`,
    related: ["sign-in-and-devices", "two-step-sign-in"],
  },
  {
    slug: "security-check-up", title: "Check how safe your account is", topic: "start",
    summary: "One screen reads the real state of your sign-in, connections and keys, and says what to look at.",
    words: "security checkup review safe audit score",
    screens: [{ href: "/security/account", label: "Security check-up" }],
    body: `
Open [Security check-up](/security/account). It looks at your sign-in, your devices, the people who share your mailbox, API keys, connections and what is kept.

Things marked “Look at this” come first, each with a button to the right screen. The rest is listed below, so you can see what was checked. There is no score.

The page reads the state each time you open it. It changes nothing by itself.
`,
    related: ["two-step-sign-in", "connections-and-keys", "sign-in-history"],
  },
  {
    slug: "connections-and-keys", title: "End what is connected to your mailbox", topic: "data",
    summary: "See each connection and API key, what it may do, and stop it with one button.",
    words: "connected apps oauth revoke access permission slack telegram composio key",
    screens: [{ href: "/security/account/apps", label: "Connections" }, { href: "/security/account/api-keys", label: "API keys" }],
    body: `
[Connections](/security/account/apps) lists your connected mailboxes, the Slack or Telegram channels that get messages, outside calendars, tool servers and webhooks, with what each may do.

- “End access” stops the app from reading and changing a mailbox, for everyone who shares it. Only its owner can do this. The rules and records here stay.
- “Remove” deletes a channel, a tool server or a webhook with its saved key or address. A tool server that a rule still uses has to be taken out of that rule first.
- “Disconnect” deletes the key to a calendar and the copies of its events.

If the mail service does not answer, the app says so. Then also remove the access in your Google account.

[API keys](/security/account/api-keys) shows who made each key, what it may do and when it was last used. “Revoke” stops it at once, for good. New keys are made on [API](/developers).
`,
    related: ["api-keys", "notifications", "security-check-up"],
  },
  {
    slug: "trusted-and-blocked-senders", title: "Trust an address, or block a whole domain", topic: "tidy",
    summary: "Mail from a blocked domain is labelled and archived, never deleted. A trusted address is left alone.",
    words: "allow list whitelist blacklist blocklist domain spam safe sender",
    screens: [{ href: "/security/account/senders", label: "Trusted and blocked" }],
    body: `
Open [Trusted and blocked](/security/account/senders).

## Block a domain

Type the part after the @ and press “Block”. New mail from there gets the label “Blocked domain” and leaves the inbox. You can undo it for each email on [Activity](/). Mail that is already in your inbox stays.

Addresses at subdomains are not covered. Add those too. Large public mail services cannot be blocked as a whole, because everyone else there would be blocked as well.

Blocking works through one of your rules, so it appears on [Rules](/rules).

## Trust an address

The cold email filter leaves a trusted address alone, and a blocked domain does not apply to it. Your other rules still do.

To stop a single sender, see [Unsubscribe and stop senders](/help/unsubscribe-and-stop-senders).
`,
    related: ["unsubscribe-and-stop-senders", "cold-email"],
  },
  {
    slug: "retention-and-ai-record", title: "Choose how long records are kept, and see what went to a model", topic: "data",
    summary: "Have old records removed by themselves, after a preview. A separate list names every email a model has read.",
    words: "retention old automatic expire clean records",
    screens: [{ href: "/privacy-choices", label: "Privacy choices" }, { href: "/privacy-choices/retention", label: "How long to keep" }, { href: "/privacy-choices/ai", label: "What the AI has seen" }],
    body: `
## How long to keep

Everything here is off until you turn it on. On [How long to keep](/privacy-choices/retention), pick a time for one kind of record and press “See what would go”. You get the exact number first. Then remove them once, or turn on “Remove older ones automatically”.

- Your mailbox is never touched.
- What still waits stays: approvals and scheduled emails.
- Changes from the last 30 days stay, so that undo keeps working.
- Old log entries and digests are emptied. An empty line remains, so that no email is handled twice.

What was removed is listed under [Past removals](/privacy-choices/retention/history).

## What the AI has seen

[What the AI has seen](/privacy-choices/ai) lists each email that was sent to a model: when, to which model, for what, and which part of the text. Below the list, the page names the few uses it cannot show for each email.
`,
    related: ["what-the-ai-sees", "what-is-stored", "export-and-delete"],
  },
  {
    slug: "close-your-account", title: "Close your account", topic: "data",
    summary: "Everything stops at once and is deleted after 14 days. Signing in before then cancels it.",
    words: "delete account leave cancel erase gdpr goodbye close transfer owner",
    screens: [{ href: "/security/account/close", label: "Close your account" }],
    body: `
1. If you like, [download your data](/privacy-choices/export) first.
2. Open [Close your account](/security/account/close). It shows what happens to each mailbox.
3. Type your address and press “Close my account”.

## What happens

- **At once:** you are signed out everywhere. No rule runs in your own mailboxes. Emails waiting to be sent are cancelled and API keys are revoked. Your booking page goes offline.
- **For 14 days:** nothing is deleted. Sign in and your account is open again. What was cancelled stays cancelled, and mail that came in meanwhile is not handled later.
- **Then:** your sign-in, your own mailboxes in the app and the records about you are deleted. This cannot be undone.

The emails at your mail provider stay as they are. Guests who booked a time are not told, so cancel those meetings yourself first.

## Mailboxes you share

If you own a mailbox that others use, [hand it over](/team/transfer) or remove it first. The screen says how many people use it. A mailbox that someone else owns stays with them. Your comments there stay too, without your name.
`,
    related: ["export-and-delete", "what-is-stored"],
  },
];
