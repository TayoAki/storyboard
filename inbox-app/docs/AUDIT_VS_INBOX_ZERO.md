# Audit: this app compared with Inbox Zero

Date: 2026-12-31. Inbox Zero side: read from its public source at commit `dd7d944` (screens, API routes, action modules, database models). It was not run, so a feature is counted as present there when its screens and routes exist; depth and polish were not judged. Our side: what is merged on the branch, plus what the seven wave-two agents are building right now (marked "in progress": not merged, not yet verified by me).

This is a feature inventory only. Nothing here was copied from Inbox Zero's code or design.

## Size

| | Inbox Zero | Ours (merged) |
|---|---|---|
| Screen files in the signed-in app | about 300 | 37 |
| Pages | about 35 | 20 |
| Reusable component files | about 150 | 100 |
| API route files | several hundred | 53 |
| Database tables | 95 | 32 |
| Languages | 10 | 1 |
| Mail providers working | Gmail, Outlook | sandbox only |

## Summary

| Status | Count | Areas |
|---|---|---|
| We have it | 12 | rules, patterns, test and backfill, plain-English rules, reply tracking, senders and unsubscribe, analytics of the automation, usage, digest, settings, onboarding, activity |
| In progress (wave two) | 7 | mail client reading, mail client writing, sign-in and several mailboxes, evaluations, writing style and saved replies, cleanup, public API |
| Missing | 24 | listed below |
| Left out on purpose | 4 | delete action, outgoing webhooks, server-side unsubscribe clicks, auto-sending AI-written text |

## Area by area

### Core automation

| Inbox Zero | Ours | Status |
|---|---|---|
| Rules with fixed conditions and AI instructions | Rule builder, edit, reorder, duplicate | Have |
| Learned patterns per rule | Patterns plus suggestions | Have |
| Test rules, run on past mail | Test lab dry run and backfill | Have |
| Rule run history | Activity with per-email timeline | Have |
| Chat assistant that edits rules | Assistant (proposals the user confirms) | Have |
| Several rules can apply to one email | First matching rule only | **Missing** |
| Conversation status labels (to reply, FYI, awaiting reply, actioned) applied in the mailbox | Reply tracking lists inside the app; no mailbox labels | **Partial** |
| Delayed actions ("archive after 2 days") | None | **Missing** |
| Attach files to drafted replies | None | **Missing** |
| Move to folder, mark spam | Not available as actions | **Missing** |
| Digest as a rule action ("add this to my digest") | Digest exists, but rules cannot route mail into it | **Partial** |
| Notify or draft into Slack, Teams, Telegram | None | **Missing** |
| Call a tool on a connected integration (MCP) from a rule | None | **Missing** |
| Cold email blocker with its own screen and a notify-sender action | One starter rule template | **Partial** |
| Sender categories ("smart categories") | None | **Missing** |
| Stale AI draft cleanup | None | **Missing** |
| Knowledge base for drafting | Facts and saved replies | In progress |
| Learned writing style, persona | Writing profile, learn-my-style | In progress |
| Delete action, outgoing webhook action | Not offered | Left out on purpose |

### Mailbox tools

| Inbox Zero | Ours | Status |
|---|---|---|
| Bulk unsubscribe | Senders screen | Have (the user opens the link; no automated browser unsubscribe) |
| Bulk archive, inbox cleaner | Per-sender archive with undo; cleanup tool | Have / in progress |
| Reply Zero (needs reply, awaiting) with follow-up reminders | Replies with follow-up drafts | Have |
| Email analytics: received and sent volume, response times, who emails you most | Insights covers what the automation did, not mailbox-wide volume or response time | **Partial** |
| Weekly summary and inbox-health emails | Daily digest only | **Partial** |

### Mail client

| Inbox Zero | Ours | Status |
|---|---|---|
| Inbox, thread reader, search, labels | Mail client, reading | In progress |
| Compose, reply, forward, drafts, scheduled send | Mail client, writing | In progress |
| HTML email rendering with image proxy | Text only | **Missing** |
| Attachments (view, download, send) | None | **Missing** |
| Split inbox tabs | None | **Missing** |
| Snooze threads | Snooze exists only inside reply tracking | **Partial** |
| All accounts in one inbox | One mailbox at a time | **Missing** |
| Sent-mail open tracking | None | **Missing** |
| Compose autocomplete, translate an email | None | **Missing** |
| Team comments on threads | None | **Missing** |
| Offline local mailbox store | None | **Missing** |

### Beyond email

| Inbox Zero | Ours | Status |
|---|---|---|
| Calendar connections, availability, booking links | None | **Missing** |
| Meeting briefs before meetings | None | **Missing** |
| Meeting recorder, transcripts, recap emails | None | **Missing** |
| Attachment filing to Google Drive or OneDrive | None | **Missing** |
| Slack, Telegram, Teams: chat with the assistant, notifications | None | **Missing** |
| Scheduled automation jobs and check-ins | None | **Missing** |
| Contact research and web search for context | None | **Missing** |

### Accounts, teams, money

| Inbox Zero | Ours | Status |
|---|---|---|
| Google and Microsoft sign-in | Sessions, dev sign-in, Google sign-in | In progress (Google cannot be exercised without credentials) |
| Several mailboxes per person | Mailbox switcher | In progress |
| Organisations, members, shared organisation rules | None | **Missing** |
| SSO and SCIM user provisioning | None | **Missing** |
| Billing and plans (Stripe, Lemon Squeezy, Apple) | None | **Missing** |
| Referrals | None | **Missing** |
| Admin screens | None | **Missing** |

### Platform and reach

| Inbox Zero | Ours | Status |
|---|---|---|
| Gmail directly, with push and watch renewal | Composio Gmail adapter written from docs, never run live | **Missing** in practice |
| Outlook / Microsoft 365 | None | **Missing** |
| Provider rate-limit handling | None | **Missing** |
| Public API and API keys | Versioned API, keys, docs | In progress |
| MCP server (other AI tools can drive the account) | None | **Missing** |
| Command-line tool, self-host setup wizard, production Docker image | Local dev instructions only | **Missing** |
| Desktop app | None | **Missing** |
| Mobile apps and push notifications | Phone-width web layout only | **Missing** |
| 10 interface languages | English only | **Missing** |
| Error tracking and product analytics | None | **Missing** |
| Marketing site and public docs | None | **Missing** |

## What we have that I did not find in theirs

- Undo for every reversible action, including whole batches.
- A review queue: outbound or uncertain actions wait for approval, with the text editable first.
- A stated reason on every action for why it ran or waited.
- A dry run that is tested to make no changes.
- A lead-source rule with trusted-sender, authentication, template and daily-cap checks.
- A failures screen that never blindly retries a send that may have gone out.
- An in-app evaluation screen (in progress). Theirs keeps evals in the test suite.

## What matters most among the gaps

1. **A real mailbox.** Everything here runs on the sandbox. Gmail directly or through Composio, then Outlook, is the gap that blocks real use.
2. **Billing.** Required before charging anyone.
3. **HTML email and attachments.** Without them the mail client is not a daily driver.
4. **Several rules per email, delayed actions, mailbox labels for conversation status.** The largest gaps in the core rule engine.
5. **Slack or Telegram notifications for the review queue.** The review queue is our main difference and needs a way to reach the user.
6. **Teams and shared rules.** Needed for selling to companies.

Lower priority, and deliberately outside the build plan: meeting recorder, meeting briefs, drive filing, calendar booking, desktop and mobile apps.
