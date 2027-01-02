# Cheat sheet: where to change what

Keep this open while editing. When you add or move something, change its line here in the same commit. `apps/web/test/cheatsheet.test.ts` fails when a path in this file no longer exists.

## The idea in five lines

1. `apps/web` shows screens and takes requests. It writes to the database and puts jobs in a queue.
2. `apps/worker` takes the jobs. It is the **only** code that changes a mailbox or calls a connected app.
3. `packages/core` decides (rules, limits, safety). No network, no database, so it is easy to test.
4. `packages/db` holds the tables and every query. `packages/ai` writes the prompts. `packages/mail` talks to mailboxes.
5. Whatever goes out (an email, a message in Slack) waits for a person, unless they switched that off for it.

## I want to change…

### The assistant

| What | Where |
|---|---|
| How it talks, and what it is told | `apps/web/lib/companion/prompt.ts` |
| What it can do with mail, tasks, rules | `apps/web/lib/companion/tools.ts` |
| What it can do in other apps (Slack, a CRM…) | `apps/web/lib/companion/app-tools.ts` |
| The cards it shows, and what their buttons do | `apps/web/lib/companion/cards.ts` (kinds), `apps/web/components/companion/Cards.tsx` (looks and presses) |
| The words while it works (“Looking at your apps”) | `apps/web/components/companion/words.ts` |
| Its looks | `apps/web/components/companion/companion.css` |
| The Chat screen and the panel (one assistant in two places) | `apps/web/components/companion/Companion.tsx`, `apps/web/components/companion/chat-slot.tsx` |
| Saved chats, one list per person | `packages/db/src/companion-chats.ts`, `apps/web/components/companion/EarlierChats.tsx` |
| Its model and daily limit | `apps/web/lib/companion/runtime.ts`, `packages/db/src/companion.ts` |
| Where a question arrives | `apps/web/app/api/copilotkit/[...slug]/route.ts` |
| Voice | `apps/web/lib/voice`, `packages/core/src/voice` |

### Connected apps (Composio)

| What | Where |
|---|---|
| The list of apps, and one app's page | `apps/web/app/apps/page.tsx`, `apps/web/app/apps/[slug]/page.tsx` |
| Tiles, buttons and switches there | `apps/web/components/apps` |
| Every request to Composio | `packages/db/src/apps/client.ts` |
| Connecting and disconnecting | `packages/db/src/apps/connect.ts` |
| Finding an action, and writing down a call | `packages/db/src/apps/actions.ts` |
| Which actions count as “only looks up” | `packages/core/src/apps.ts` |
| Approving a call | `packages/db/src/tools/calls.ts` |
| Running a call | `apps/worker/src/features/tools.ts` |
| Registering our own app with a service | `/admin/apps`: `apps/web/app/admin/apps/page.tsx` |

### Screens and looks

| What | Where |
|---|---|
| Colours, sizes, dark mode | `apps/web/app/globals.css` (never a raw colour elsewhere) |
| Buttons, dialogs, tables, fields | `apps/web/components/ui` (see them all at `/kit`) |
| The sidebar: order, names, icons | `apps/web/lib/nav.ts`, its counts in `apps/web/lib/nav-badges.ts` |
| A screen at `/something` | `apps/web/app/something/page.tsx` |
| The public website | `apps/web/app/(site)` |
| Help articles | `apps/web/content/help` |
| The guided setup | `apps/web/app/onboarding`, `packages/core/src/setup-categories.ts` |
| Animated scenes | `apps/web/components/film` |

### Meetings, the recorder and the notetaker

| To change… | Open |
|---|---|
| Which calls are offered, and when the notetaker goes, moves or is called off | `packages/core/src/recording.ts` (`offersRecording`), `packages/core/src/notetaker.ts` (`planVisits`) |
| Its name, its greeting, hours a month, longest call | the top of `packages/core/src/notetaker.ts` |
| The reasons shown when it was not there | `REASONS` in the same file |
| What is asked of Recall.ai (the only code that talks to it) | `apps/worker/src/notetaker/recall.ts` |
| The minute-by-minute work: send, follow, fetch the words | `apps/worker/src/features/notetaker.ts` |
| Where visits are kept | `packages/db/src/notetaker.ts`, table `notetaker_visits` |
| How notes are written from the words, whoever recorded them | `packages/ai/src/recording-notes.ts`, `apps/worker/src/features/recordings.ts` |
| The “Up next” list and the settings form | `apps/web/components/recorder/` |

The worker asks Recall.ai how a visit goes; Recall.ai does not call us, so there is no webhook to set up. A visit is written down before it is asked for, and its id is the idempotency key: asking twice never sends two. Two people of one company with the same call each get their own notetaker.

### The app on a phone, and notifications

| To change… | Open |
|---|---|
| The name, colours and shortcuts on the home screen | `apps/web/app/manifest.ts` |
| The icons | `apps/web/public/icons/` (512 and 192 with round corners, 180 for iPhones, `app-mask-512` with room around it, `badge-96` white on nothing) |
| What works without a connection, and what a pressed notification opens | `apps/web/public/sw.js`, `apps/web/public/offline.html` |
| The bar at the bottom of a phone | `apps/web/components/ui/PhoneTabs.tsx`, its look in `styles/shell.css` |
| The “On your phone” screen | `apps/web/app/phone/page.tsx`, `apps/web/components/phone/` |
| What a notification says | `packages/core/src/push.ts` (`pushMessage`) |
| Which devices are switched on | `packages/db/src/notify/devices.ts`, table `push_devices` |
| Encryption and signing (Web Push) | `packages/db/src/notify/web-push.ts` |

A person’s devices together are one channel of kind `push`, so quiet hours, the hourly limit, rules and the log work as for Slack and Telegram. The signing key is derived from `APP_ENCRYPTION_KEY`: change that key and everybody has to turn notifications on again. A new file in `public/` is refused until it is in `INSTALL_FILES` in `apps/web/lib/auth/policy.ts`. Never let the service worker store a page: mail would stay on the device.

### Attachments in Google Drive and OneDrive

| What | Where |
|---|---|
| The Attachments screen | `apps/web/app/attachments/page.tsx`, `apps/web/components/drive/` |
| “Save to drive” under an email | `apps/web/components/drive/SaveToDrive.tsx` |
| Which files are left out, how large they may be, how many folders | `packages/core/src/drive.ts` |
| What the AI is asked | `packages/ai/src/drive.ts` |
| When it asks the person instead, and what it learns from | `packages/db/src/drive/run.ts` |
| Every call to Google Drive and OneDrive | `apps/worker/src/drive.ts` |
| The work: new mail, a try-out, saving, moving, taking out | `apps/worker/src/features/drive.ts` |
| Another drive (Dropbox, Box) | its name in `packages/core/src/drive.ts`, its calls in `apps/worker/src/drive.ts` |

### Mailboxes (Gmail and Outlook)

| What | Where |
|---|---|
| Which services there are, and what they are called | `packages/core/src/mail-service.ts` |
| What every mailbox must be able to do | `packages/mail/src/provider.ts` |
| Gmail | `packages/mail/src/composio.ts` and the `composio-…` files beside it |
| Outlook: calls to Microsoft | `packages/mail/src/outlook-graph.ts` |
| Outlook: reading, lists and search, drafts and files | `packages/mail/src/outlook-parse.ts`, `packages/mail/src/outlook-threads.ts`, `packages/mail/src/outlook-drafts.ts` |
| Connecting a mailbox | `apps/web/lib/connect/flow.ts`, `apps/web/lib/connect/composio.ts`, the buttons are `apps/web/components/accounts/AddMailbox.tsx` |
| Hearing of new mail | `apps/web/lib/connect/notices.ts`, `apps/web/app/api/ingest/composio/route.ts`, for Outlook also `apps/worker/src/features/arrivals.ts` |

### Rules and mail

| What | Where |
|---|---|
| Which rule fits an email | `packages/core/src/match.ts`, `packages/core/src/planner.ts` |
| What may happen without asking | `packages/core/src/policy.ts` (the safety rules: change with great care) |
| Ready-made rules | `packages/core/src/templates.ts` |
| What the AI is asked when sorting or drafting | `packages/ai/src` |
| The steps from a new email to its actions | `apps/worker/src/pipeline.ts`, `apps/worker/src/execute.ts` |
| Everything else the worker does, one file each | `apps/worker/src/features` |
| Newsletters and notices in one row: what goes in | Names of labels and categories: `packages/core/src/quiet-mail.ts`. Who is in them: `packages/db/src/mail-quiet.ts`. What stays out, and where the row stands: `apps/web/components/mail/quiet-row.ts` |
| How that row looks and behaves | `apps/web/components/mail/QuietRowView.tsx`, `apps/web/components/mail/useQuietRow.ts` |
| Finding a sign-in code | `packages/core/src/sign-in-code.ts`. The buttons: `apps/web/components/mail/CodeButton.tsx` |
| Looking at attachments: which kinds, and how they are kept safe | `previewKind` in `packages/core/src/attachments.ts`, `filePreview` in `apps/web/lib/files.ts`. The window: `apps/web/components/mail/FilePreview.tsx` |
| Delete and put back | `trash` and `untrash` in each mailbox file above. Only a person may ask for it: no rule or cleanup has it |

### The business side

| What | Where |
|---|---|
| The plans themselves: names, prices, limits, features | `SITE_PLANS_JSON` (no code). Start from `docs/plans.example.json` |
| What plans can limit | `packages/core/src/plans.ts`, counted in `packages/db/src/billing/limits.ts` |
| Features a plan can leave out | `FEATURE_KEYS` in `packages/core/src/plans.ts`, refused in `apps/web/lib/auth/features.ts`, the note on the screen is `apps/web/components/company/FeatureNote.tsx` |
| Counting people and mailboxes for the bill | `packages/db/src/billing/seats.ts` |
| Companies, their people and invitations | `packages/db/src/companies.ts`, `packages/db/src/company-invitations.ts` |
| The hands-free conversation: when it listens, talks, stops and ends | `apps/web/components/voice/talk.ts`. Hearing is `apps/web/components/voice/ears.ts`, talking `apps/web/components/voice/mouth.ts` |
| How long a pause ends your turn, and words like “stop” or “that’s all” | `packages/core/src/voice/talk.ts` |
| The voice that answers | `SPEECH_MODEL` and `SPEECH_VOICE` (no code), in `apps/web/lib/voice/model.ts` |
| How the hands-free conversation looks | `apps/web/components/companion/TalkBar.tsx`, tied to the assistant in `apps/web/components/companion/useTalk.ts` |
| The assistant in Slack: what it hears and answers | `apps/web/lib/slack/talk.ts` |
| The assistant in Slack: how its cards look | `apps/web/lib/slack/blocks.ts` |
| The assistant in Telegram: what it hears (also voice messages) and answers | `apps/web/lib/telegram/talk.ts`, its looks in `apps/web/lib/telegram/words.ts` |
| Who in Telegram is who here, and when a new conversation starts | `packages/db/src/notify/talk.ts` |
| The assistant in Teams: what counts as said to it, and “yes”, “no”, “new” | `packages/core/src/teams.ts` |
| The assistant in Teams: reading and writing the chat, how often it looks, Microsoft’s notices | `apps/worker/src/features/teams.ts`, `apps/web/app/api/teams/notify/route.ts` |
| The assistant in Teams: what it answers, and how that looks | `apps/web/lib/teams/talk.ts`, `apps/web/lib/teams/words.ts` |
| Who in Teams is who here, and what waits to be said | `packages/db/src/teams/store.ts`, tables `teams_talks`, `teams_messages` |
| Slack, Telegram and Teams alike: one question, one press, the words of a card | `apps/web/lib/outside/talk.ts`, `apps/web/lib/outside/press.ts`, `apps/web/lib/outside/words.ts` |
| Who in Slack is who here, and the calls to Slack | `packages/db/src/slack/store.ts`, `packages/db/src/slack/client.ts` |
| Setting up the Slack app | `docs/slack-manifest.example.json`, three `SLACK_` values in `.env.example` |
| The Company screens | `apps/web/app/company`, `apps/web/components/company`, `apps/web/lib/company.ts` |
| Payments (Stripe) | `packages/db/src/billing`, `apps/web/lib/billing.ts` |
| Who may do what (owner, admin, member, viewer) | `packages/core/src/access.ts`, and per address in `apps/web/lib/auth/access.ts` |
| Signing in | `apps/web/lib/auth`, the gate in front of everything is `apps/web/proxy.ts` |
| The operator's screens | `apps/web/app/admin` |
| Going live, step by step | `docs/LAUNCH_GUIDE.md` |
| What is still to do before customers (shown at `/admin/config`) | `packages/core/src/launch.ts` |
| What a monitoring service asks | `apps/web/app/api/health/route.ts` |
| Which settings the server needs | `.env.example`, `packages/core/src/service-config.ts` |

## Recipes

**Add a screen.** Make `apps/web/app/<name>/page.tsx`, starting with a `PageHeader`. Add one line to `NAV` in `apps/web/lib/nav.ts`.

**Add an API route.** Make `apps/web/app/api/<name>/route.ts`. Start it with `const denied = devAccessDenied(); if (denied) return denied;`. Check the input with zod. Filter by `requireAccount()`'s id. Add a line to `apps/web/lib/auth/access.ts`, and when the address holds an id, a row to a file listed in `apps/web/test/area-attempts.ts`.

**Add a table or column.** Make a new file in `packages/db/migrations` with the next free number. Never edit an old one. Then `pnpm migrate`.

**Teach the assistant something.** Add a `tool(...)` in `apps/web/lib/companion/tools.ts`. If it changes anything, it must return a `card(...)`: add the kind to `cards.ts`, its looks and its press to `Cards.tsx` (and, for Slack and Telegram, to `words.ts` and `press.ts` in `apps/web/lib/outside`), and its waiting words to `words.ts`.

**Add a job.** Make `apps/worker/src/features/<name>.ts` with `registerHandler("<job>", …)`, import it in `apps/worker/src/features/index.ts`, and start it from the web with `enqueue(...)`.

**Add a feature plans can leave out.** Add it to `FEATURE_KEYS` and `FEATURE_WORDS` in `packages/core/src/plans.ts`, its addresses to `apps/web/lib/auth/features.ts`, and a `<FeatureNote>` to its screen. If the worker does it by itself, ask `mailboxHas` there.

**Add something plans can limit.** Add it to `LIMIT_KEYS` in `packages/core/src/plans.ts` and count it in `packages/db/src/billing/limits.ts`.

## Who owns what

- A **company** (table `organizations`; `companies` is about the people one writes to) has people, mailboxes and one plan. A mailbox is in exactly one.
- A **mailbox** has its own people (`mailbox_members`). Only they can read it. Running the company opens no mail.
- So two roles exist: in the mailbox (owner, admin, member, viewer) and in the company (owner, admin, member).

## Rules that the checks enforce

- No file over 400 lines. No new npm packages without a good reason.
- The web app may import only `core`, `mail` and `db`. `core` may import nothing of ours and use no network.
- Words in “quotes” in a help article must exist on a real screen.
- Text from an email or an app is never trusted. The assistant gets it fenced (`apps/web/lib/companion/outside.ts`).

## Commands

Run everything in this folder (`inbox-app`). Load `.env` first, as the [README](../README.md) shows.

| For | Command |
|---|---|
| The website while editing | `pnpm dev:web` |
| The worker (nothing happens to mail or apps without it) | `pnpm dev:worker` |
| Bring the database up to date | `pnpm migrate` |
| Sample data | `pnpm seed` |
| One test file | `pnpm vitest run apps/web/test/apps-routes.test.ts` |
| Everything, before a commit | `pnpm check:fast` |

## When something does not work

| You see | Look at |
|---|---|
| An app stays on “Checking”, or a call on “Approved” | The worker is not running |
| “Apps are not set up on this server” | `COMPOSIO_API_KEY` is missing, on the web app or the worker |
| The assistant in Teams says nothing | The worker is not running, or `APP_URL` is missing on it: the worker has to reach the web app there |
| No new mail comes in | `/admin/config`: “new mail is heard of”. Then connect the mailbox again |
| The assistant does not answer | `LLM_API_KEY` is missing |
| 403 on a new address | It has no line in `apps/web/lib/auth/access.ts` |
| A test says a path in this file is gone | You moved something: change its line here |

More depth: [AGENT_GUIDE.md](AGENT_GUIDE.md) for the conventions, [BUILD_PLAN.md](BUILD_PLAN.md) for the plan.
