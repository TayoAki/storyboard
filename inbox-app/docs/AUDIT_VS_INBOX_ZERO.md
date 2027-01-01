# Audit: this app compared with Inbox Zero

Date: 2026-12-31, after our third wave. Inbox Zero side: read from its public source at commit `dd7d944` and not looked at again for this update. It was not run, so a feature counts as present there when its screens and routes exist; depth and polish were not judged. Our side: merged and tested.

This is a feature inventory only. Nothing here was copied from Inbox Zero's code or design.

**Read this first.** Counts say how much there is, not how good it is. Inbox Zero runs on real Gmail and Outlook accounts for real users. Ours has only run on its built-in test mailbox.

## Size

| | Inbox Zero | Ours |
|---|---|---|
| Screen files | about 300 (signed-in app) | 390 (everything, public site and admin included) |
| Reusable component files | about 150 | 403 |
| API route files | several hundred | about 375 |
| Database tables | 106 | 229 |
| Languages | 10 | 1 |
| Mail providers used by real people | Gmail, Outlook | none yet |

## Still missing here

| Inbox Zero has | Ours |
|---|---|
| Gmail and Outlook in daily use | Gmail through Composio is written, never run live. No Outlook |
| Microsoft sign-in, single sign-on, user provisioning | Google sign-in written, never run live. The rest not built |
| 10 languages | English only |
| Desktop and phone apps, push notifications | Phone-width web pages only |
| Production container image, setup wizard, command-line tool | Local instructions only |
| Payments in use | Built, never run against Stripe |
| Meeting recorder and transcripts | Not built. Meetings work from mail and typed notes |
| Filing attachments to Google Drive or OneDrive | Not built |
| Chat with the assistant in Slack, Telegram or Teams | Notifications in Slack and Telegram, with Approve and Reject buttons in Telegram. No chat, no Teams |
| Web research about contacts | Not built. People are built from the user's own mail |
| Open tracking, AI autocomplete while writing, offline mailbox, referrals | Not built |
| Error tracking service | An admin error screen only |

## Closed since the last audit

Several rules on one email. Status labels in the mailbox. Delayed actions. Files on drafted replies. Move to folder and spam. Digest as a rule action. Slack and Telegram notifications. Calling a connected tool from a rule. Cold-email screens. Sender categories. Draft cleanup. Mailbox-wide reports. HTML email and attachments. Inbox tabs, snooze, all mailboxes in one list, translation, team comments. Calendar, booking and meeting briefs. Teams, roles and shared rules. Billing. Admin console. A tool server other AI programs can use. Public site and help.

## What we have that I did not find in theirs

- Undo for every reversible action, whole batches included.
- "Wrong choice?" on every email: the app puts that email right and changes the rules, after showing what will change.
- A review queue with the text editable before anything goes out, and a stated reason on every action.
- A lead rule with trusted-sender, authentication, template, do-not-contact and daily-cap checks, and leads and follow-up sequences around it.
- A dry run that is tested to change nothing, and a failures screen that never blindly repeats a send that may have gone out.
- Tasks from email with undo, quotes checked against the email, and reminders.
- Approval rules for teams (two approvers, who may approve what).
- Evaluations inside the app.
- Closing an account with a check that nothing about the person is left.

## Left out on purpose

Deleting email by rule, opening web pages from an email on the server (unsubscribing uses only the one-press request or the address a sender offers), and sending AI-written text without a person seeing it.

## What matters most now

1. **One real Gmail account, end to end.** Nothing else on this list matters before it.
2. **Google sign-in and hosting**, so that somebody other than the developer can use it.
3. **Stripe with a test key**, then real prices.
4. **Outlook**, which companies will ask for.
