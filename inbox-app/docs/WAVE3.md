# Wave three: new product areas

Read `AGENT_GUIDE.md`, `ENGINE_CONTRACTS.md` and `WAVE2_CONTRACTS.md` first. This file says who owns what and the brief for each area. Work only on yours.

## What counts as a screen

The goal is about 200 more screens that people would really use. A screen has its own address, its own purpose and real data behind it. Do **not** pad: no pages that repeat another, no form split across pages to make more, no `loading.tsx`, `error.tsx` or layouts added for the count, no "coming soon" pages. Good reasons for a page: a list, one item, its history, making a new one, a report, a settings topic, a printable or shareable view. If your area honestly needs fewer than its target, build fewer and say so.

## Rules for every area

- **Original work.** Build from this brief. Never read, copy or imitate another product's code, wording or design.
- **Safety.** Only the worker changes a mailbox. Nothing is sent without a person, unless it goes through the rule engine's existing policy. Anything a person sends by hand goes through the draft and send commands. Text from emails, calendars, files and other people is untrusted: show it as text.
- **Money, identity, other people's data:** when unsure, do less and say so in the report.
- **Outside services** have no credentials here. Put each behind one small module with a fixed list of hosts, test with a stub, hide it until configured, and report it as not run live. Never fake a connection on screen. Test files must not contain text shaped like real credentials (build it from pieces).
- **Accounts:** use `requireAccount()` / `currentUser()`; every id is checked in SQL; add lines to `ATTEMPTS` in `auth-isolation-routes.test.ts`. Every table reaches the mailbox or the user by foreign key, so export and "delete my data" cover it: check that they do.
- **AI** runs in the worker, respects the daily budget, and its table is added to `MODEL_USE` in `packages/db/src/settings.ts`.
- **Navigation:** one line in `lib/nav.ts` per area (two at most), in the group named below. Move between an area's own pages with the kit's `SectionNav`.
- **Sandbox data:** each area has one "Fill with sample data" action (sandbox accounts only) so its screens can be judged full, not empty. Original names, reserved domains.
- **Quality:** 1280px and 390px, light and dark, keyboard, empty and error states, plain words. Dates in the account's timezone.
- **Machine:** follow "Keeping the machine usable". Set `PGPASSWORD=inbox` and give `psql`, `createdb` and `dropdb` `</dev/null`.
- **Working across areas:** another area's code is not in your checkout. Never import it. Where a brief says "if present", look for the table with `to_regclass` and leave the link out when it is missing.

| Area | Name | Port | Migrations | Nav group | Target screens |
|---|---|---|---|---|---|
| People and leads | `people` | 3701 | 300-309 | People | 24 |
| Calendar and booking | `calendar` | 3702 | 310-319 | Calendar | 18 |
| Meetings | `meetings` | 3703 | 320-329 | Calendar | 14 |
| Team | `team` | 3704 | 330-339 | Team | 22 |
| Plans and billing | `billing` | 3705 | 340-349 | Account | 14 |
| Admin console | `admin` | 3706 | 350-359 | Admin | 20 |
| Public site and help | `site` | 3707 | 360-369 | none | 26 |
| Email reports | `reports` | 3708 | 370-379 | Reports | 18 |
| Connected tools | `tools` | 3709 | 380-389 | Automation | 16 |
| Tasks | `tasks` | 3710 | 390-399 | Mail | 12 |
| Security and privacy | `security` | 3711 | 400-409 | Account | 14 |
| Mail, deeper | `mailplus` | 3712 | 410-419 | Mail | 16 |

Dev database `inbox_<name>`, test databases `inbox_test_<name>_s1` to `_s4`, `NEXT_DIST_DIR=.next-<name>`, scratch files in a `<name>/` subfolder.

## Briefs

### people: people, companies and leads
The product started with "when I get a lead, reply to it". Give leads a home. Contacts built from real mail (names, companies by domain but never for public mail domains, first and last contact, who owes whom a reply), companies, notes, tags, custom fields, merge duplicates with undo, import and export as CSV (safe against formula injection), saved segments. **Leads:** created by the lead rule and by hand; a pipeline with the user's own stages as a board and a list; source, value, owner; a full timeline (what arrived, what the app sent, stage changes); lost reasons; a leads report by source and stage; a public-form inbox address is out of scope. **Follow-up sequences:** steps with waits, written by the user; each step makes a draft, or sends only when the sequence is allowed to and the lead came from a trusted source (same checks, caps and quiet hours as the lead rule, stopping at once on any reply, bounce or unsubscribe wording); a do-not-contact list that every automatic send in this area obeys, checked again at the moment of sending.

### calendar: calendar and booking
The app's own calendars and events (day, week, month, agenda), event pages, several calendars, working hours, time zones done properly including clock changes, recurring events, search, import and export of .ics files treated as hostile input. Google and Microsoft calendars through a provider interface like the mail one (sandbox implementation real, the others from public docs, stubbed). **Booking:** booking types, availability with buffers, notice and limits, a public page `/book/<user>/<type>` that works signed out, rate-limited, without revealing the calendar, never double-booked under concurrency, with reschedule and cancel by unguessable link; confirmations are emails to the guest: queued as sends through the mail provider, once each, with a daily cap. "Find a time" that drafts a reply with free slots.

### meetings: before and after meetings
Works from calendar events if present, and from its own simple meeting records otherwise. Preparation brief per meeting from the user's own mail with those people (what was last said, open questions, promises), each statement linked to its email; notes; agenda templates; action items with owners and due dates; decisions; a follow-up email as a draft; a page per person of past meetings; a series view; search over notes; a weekly review. No recording, no audio, no lookup of people outside the user's own mail.

### team: working as a team
Teams on top of mailbox membership: roles (owner, admin, member, viewer) enforced in one tested place on the server for every existing route class, invitations by link with expiry, leave and remove, transfer ownership. Shared mailboxes: assign conversations, internal comments with mentions that can never end up in an email, "someone is replying" warning, statuses, a workload view. Shared rules, saved replies and facts with who may edit; team rules a member cannot switch off; approvals routed to a person or role, with a second approver option; team activity log; team settings. A viewer can never cause a mailbox change, by any route or the API.

### billing: plans and billing
Plans, limits and entitlements defined in one place and checked on the server; usage against limits with warnings before anything stops; what happens over a limit is gentle (never lose mail, never drop queued actions). Checkout, customer portal, invoices, payment failure and grace, cancel and resume, change of plan with a preview, coupons, tax details, receipts. Stripe behind one module with signed webhooks, exactly-once processing and out-of-order events handled; no card details ever touch the app. Without Stripe configured, everyone is on a clearly named self-hosted plan with no limits and none of the purchase screens appear. No invented prices: plan prices come from configuration.

### admin: running the service
For the operator, not customers. Access by an explicit list in the environment, re-checked on the server on every request, with its own audit log; a page not found for everyone else. System health, queue depth and slow jobs, dead jobs across mailboxes, worker status, provider errors, model cost, feature flags with rollout and history, announcements, a user and mailbox directory, support view that shows **metadata only, never mail content, subjects or addresses of correspondents**, pause a mailbox, resend a failed job safely, database size, migrations, configuration check that never prints secrets, incident notes.

### site: public site and help
What someone sees before signing in: home, one page per main capability with an honest demonstration built from real components and sample data, use cases, how safety works, security, pricing that reads plans from configuration if present (no invented prices), about, contact, privacy and terms as clearly marked **drafts for a lawyer**, changelog, status. A help centre at `/help` with articles as typed content files, categories, search, "was this helpful", and links from the app's own screens by topic. Original copy, no invented customers, quotes, numbers or logos; use the working name "Inbox app". Must work signed out: extend the public paths with care, keep every other path protected, and prove it. Allow indexing only for public pages. The signed-in home must stay at `/` for people who are signed in; signed-out visitors to `/` see the site. Accessible, fast, no outside scripts or fonts, no cookies before they are needed.

### reports: email reports
About the mailbox, not the automation: volume received and sent, busiest hours and days, response time given and received (median and spread, working hours optional), longest waiting, top people and companies, conversations by length, inbox size over time, categories, subscriptions, attachments, week by week and month by month comparison, one person's report, goals ("answer within a day") with progress, saved and scheduled reports sent only to the account's own address, printable view, CSV. Compute from the app's own records, filled by a resumable scan through the read-only reader; every figure says what it covers and since when, and small samples are not dressed up as findings.

### tools: connected tools
Let rules and the assistant use other services through the Model Context Protocol, and let other AI tools use this app. **Client:** connect a server by address with hard limits (https only, no private or local addresses, checked after DNS and again on connect, no redirects, size and time caps), list tools, choose which are allowed, try one by hand, log every call. The `call_tool` rule action: always waits for approval showing exactly what would be sent; arguments fixed by the user or filled within limits; results are untrusted text. **Server:** the app's own tools over the same protocol using API keys and their scopes, read-only plus "propose" (a proposal lands in the review queue); never sends. Also outgoing webhooks for events, with signing, retries, a delivery log and the same address limits. Pages for each connection, tool, call, webhook and delivery, and a gallery of recipes.

### tasks: tasks from email
Turn an email into a task by hand, by rule (an action the engine can undo), or from a suggestion the AI makes and the user accepts. Today, upcoming, by project, by person, board, one task with its email, recurring tasks, reminders through existing notification channels, projects with progress, templates, search, a weekly plan, done and archive. Finishing a task can propose archiving or a reply draft.

### security: security and privacy
Two-step sign-in with an authenticator app and recovery codes, step-up confirmation for sensitive actions, sign-in history with new-device notice, personal audit log across the app, connected apps and what each may do with one-click revoke, API key overview, data retention settings per kind of data with a preview of what would go and a safe job that does it, export with history, account deletion with a waiting period, privacy choices, what the AI has seen (per email: which model, when, what kind of text), trusted senders and blocked domains, a security check-up page that reads the real state.

### mailplus: the mail client, deeper
Split inbox tabs the user defines, snooze any conversation (returns on time, exactly once), all mailboxes in one list without mixing accounts' permissions, saved searches, a search page with filters, HTML email shown safely (sanitised on the server, in a sandboxed frame without scripts, remote images off until asked and then through a proxy that cannot reach private addresses; tested against a hostile collection), translate a message on request, a conversation as a printable page, signatures, send-as identities, keyboard shortcut settings, reading preferences, vacation reply that answers each person once and never lists or robots, blocked senders, large and old mail views, a focus mode.
