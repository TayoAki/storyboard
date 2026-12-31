# Inbox Zero — Complete System Specification

How the software works, written in the spec-first format of the `site-clone` skill: one document that is the single source of truth, with exact values taken from the source and no approximations.

- **Source:** `github.com/elie222/inbox-zero` at commit `dd7d94484715abc5b06a217300d753d8ee81b9e5`
- **Method:** read from the repository, not scraped from the live site. Every value below was read from the file named beside it. Paths are relative to the repo root.
- **Not covered:** the marketing site (cloned at install time from a separate repository by `clone-marketing.sh`), the closed-source iOS app, and anything only observable on a running instance.
- **License reminder:** this document describes behaviour. The code itself is AGPL-3.0 with a no-commercial-monetization clause, and `apps/web/ee/` is under a separate commercial license. Copying code, the name or the brand into a product you sell needs written permission from Inbox Zero Inc.

---

## 1. Project Overview

| Item | Value |
|---|---|
| Product | Inbox Zero, an AI email assistant plus an email client |
| What it does | Connects to an existing Gmail or Outlook mailbox and automatically labels, archives, drafts replies to, forwards and tracks email according to rules the user writes in plain English |
| What it is not | It does not host mail. All mail stays in the user's Gmail or Microsoft 365 mailbox |
| Repo shape | pnpm + Turborepo monorepo, 5,340 tracked files |
| Main app | `apps/web` (package name `inbox-zero-ai`), a Next.js App Router application |

### 1.1 User-facing features (`README.md`)

- AI Rules for email
- Reply Zero (track mail to reply to and mail awaiting a reply)
- Bulk Unsubscriber
- Bulk Archiver
- Cold Email Blocker
- Email Analytics
- Meeting Briefs
- Smart Filing (attachments to Google Drive or OneDrive)
- Slack and Telegram integration
- An email client for web and desktop with split inbox, multiple accounts and team comments

### 1.2 Tech stack (`apps/web/package.json`)

| Layer | Library | Version |
|---|---|---|
| Framework | next | 16.5.2 |
| UI | react | 19.3.1 |
| Styling | tailwindcss (+ shadcn/ui, lucide-react 1.70.0) | 3.4.17 |
| Language | typescript | 6.0.3 |
| ORM | prisma / @prisma/client (PostgreSQL via `@prisma/adapter-pg`) | 7.10.1 |
| Auth | better-auth | 1.7.30 |
| AI SDK | ai (Vercel AI SDK) | 7.1.8 |
| Validation | zod | 4.6.7 |
| Client data | swr | 2.5.1 |
| Mutations | next-safe-action | 8.7.3 |
| Forms | react-hook-form | 7.93.0 |
| Client state | jotai | 3.0.1 |
| Queues | @upstash/qstash 2.12.1, bullmq 6.7.2, @vercel/queue 0.11.0 | |
| Cache | @upstash/redis | 1.41.0 |
| Mail APIs | @googleapis/gmail 22.0.2, @microsoft/microsoft-graph-client 3.0.7 | |
| Billing | stripe | 23.1.0 |
| i18n | @lingui/core | 6.12.0 |
| Errors / analytics | @sentry/nextjs 10.76.2, posthog-js 1.447.3 | |
| MCP | @modelcontextprotocol/sdk | 1.32.2 |
| PWA | serwist | 9.5.13 |
| Tests | vitest 4.1.12, @playwright/test 1.62.1 | |

Runtime: Node 24.x, pnpm 12.18.0 (`package.json`).

---

## 2. Repository Map

### 2.1 Apps

| Path | What it is |
|---|---|
| `apps/web` | The product: UI, API routes, webhooks, rule engine, AI calls, database schema |
| `apps/desktop` | Electron shell for the web app |
| `apps/worker` | Worker process that consumes BullMQ jobs (self-hosted queue backend) |
| `apps/unsubscribe-worker` | Opt-in browser automation that completes unsubscribe pages in a sandbox. Not started by default |
| `apps/image-proxy`, `apps/image-proxy-aws` | Proxies for images inside emails (Cloudflare Worker and AWS variants) |

### 2.2 Packages

| Path | What it is |
|---|---|
| `packages/mail-core` | Portable mailbox schemas, query semantics, command state and engine API |
| `packages/mail-sqlite` | Shared SQLite mailbox schema, queries and transactional store |
| `packages/mail-react` | Thin React bindings for the mail engine |
| `packages/mail-ui` | React DOM mail presentation shared by web and Electron |
| `packages/email-editor` | Email HTML contracts and a Squire-based web editor |
| `packages/cli` | Setup and management CLI (`npx @inbox-zero/cli setup`, `start`) |
| `packages/api` | CLI for the external API |
| `packages/scheduling`, `packages/network`, `packages/image-proxy` | Shared helpers |
| `packages/loops`, `packages/transactional-email` | Outbound product email |
| `packages/tinybird`, `packages/tinybird-ai-analytics` | Analytics pipelines |
| `packages/tsconfig` | Shared TypeScript configs |

### 2.3 Inside `apps/web`

| Path | Contents |
|---|---|
| `app/(app)/[emailAccountId]/` | Signed-in screens: `mail`, `assistant`, `automation`, `bulk-unsubscribe`, `bulk-archive`, `quick-bulk-archive`, `clean`, `cold-email-blocker`, `smart-categories`, `briefs`, `meetings`, `calendars`, `drive`, `channels`, `integrations`, `compose`, `stats`, `usage`, `organization`, `permissions`, `settings`, `setup`, `onboarding`, `debug` |
| `app/api/` | HTTP routes: webhooks, cron, chat, public API, MCP, billing |
| `utils/ai/` | Prompts, the rule engine (`choose-rule/`), actions, assistant chat |
| `utils/email/` | The `EmailProvider` interface and its Gmail and Outlook implementations |
| `utils/webhook/` | Push-notification processing |
| `utils/llms/` | Model selection, provider wiring, retries, usage tracking |
| `utils/queue/`, `utils/upstash/`, `utils/scheduled-actions/` | Background jobs and delayed actions |
| `utils/actions/` | Server actions and their Zod validation schemas |
| `prisma/schema.prisma` | Database schema: 95 models |
| `ee/` | Billing code under the commercial license |

---

## 3. System Architecture

### 3.1 Components

| Component | Role | Source |
|---|---|---|
| Web and desktop UI | Next.js pages; Electron wraps the same app | `apps/web/app/layout.tsx` |
| Better Auth | Google and Microsoft sign-in; stores mailbox OAuth tokens in the `Account` table through the Prisma adapter | `apps/web/utils/auth.ts:231-273` |
| Server actions and API | Mutations are `next-safe-action` server actions; reads are API routes fetched with SWR | `apps/web/utils/middleware.ts` |
| Mail webhooks | Receive new-mail pushes from Gmail and Outlook | `apps/web/app/api/google/webhook/route.ts`, `apps/web/app/api/outlook/webhook/route.ts` |
| EmailProvider adapter | One interface, two implementations (`GmailProvider`, `OutlookProvider`) | `apps/web/utils/email/provider.ts:19-65` |
| Rule engine | Matches an email to rules and prepares actions | `apps/web/utils/ai/choose-rule/` |
| Action executor | Runs actions against the mailbox and records outcomes | `apps/web/utils/ai/choose-rule/execute.ts`, `apps/web/utils/ai/actions.ts` |
| Assistant chat | Tool-calling agent that searches mail and creates or updates rules | `apps/web/app/api/chat/route.ts:77`, `apps/web/utils/ai/assistant/chat.ts:90` |
| Scheduled actions | Delayed actions and cron sweeps | `apps/web/utils/scheduled-actions/` |
| Job queue | Vercel Queues, BullMQ, Upstash QStash or an internal HTTP fallback | `apps/web/utils/queue/dispatch.ts` |
| PostgreSQL | All persistent state | `apps/web/prisma/schema.prisma` |
| Redis | Rate-limit state, locks, caches | `apps/web/utils/redis/index.ts` |
| LLM providers | Anthropic, OpenAI, Azure OpenAI, Google, Groq, Cerebras, OpenRouter, Vercel AI Gateway | `apps/web/utils/llms/config.ts:23-30` |
| Public API and MCP server | REST API (`/api/v1/rules`, `senders`, `stats`) and an MCP endpoint (`/api/mcp-server`) | `apps/web/app/api/v1/`, `apps/web/app/api/mcp-server/route.ts` |

### 3.2 Route middleware (`AGENTS.md`)

| Wrapper | Use |
|---|---|
| `withError` | Public routes, no auth (webhooks, cron) |
| `withAuth` | User-level routes |
| `withEmailAccount` | Routes scoped to one connected email account |

Rules of the codebase: mutations are server actions, not POST routes (mobile-native integrations are the exception); one resource per API route file; validation schemas live in `utils/actions/*.validation.ts`.

---

## 4. Core Flow: Life of One Incoming Email

### Step 1 — Push arrives

Gmail publishes to Google Pub/Sub, which POSTs to `/api/google/webhook?token=...`. The body carries base64url-encoded JSON with `emailAddress` and `historyId`. Outlook sends Microsoft Graph change notifications to `/api/outlook/webhook` and is verified with `clientState`.

### Step 2 — Verify and acknowledge (`app/api/google/webhook/route.ts`)

| Condition | Response |
|---|---|
| `GOOGLE_PUBSUB_VERIFICATION_TOKEN` not set | 503 |
| Token in the query string does not match | 403 |
| Payload cannot be decoded | 400 |
| Gmail rate limit currently active for the account | 200, marks the account for later catch-up, does no work |
| Otherwise | 200 immediately; processing continues in the background via `after()` |

`maxDuration` is 300 seconds. Connected clients are notified that the mailbox changed before history processing starts.

### Step 3 — Fetch new messages (`utils/webhook/google/process-history.ts`)

1. Load and validate the email account: tokens present, premium state, whether rules exist.
2. Read Gmail history starting from `EmailAccount.lastSyncedHistoryId`.
3. Process each history item.
4. Advance `lastSyncedHistoryId` with a conditional SQL update that only moves forward (`"lastSyncedHistoryId" IS NULL OR CAST(... AS NUMERIC) < new value`), so duplicate or out-of-order pushes are safe.

### Step 4 — Message gates (`utils/webhook/process-history-item.ts`)

Checked in this order. The first one that applies ends processing for that message.

| # | Check | Outcome |
|---|---|---|
| 1 | Sender is on the ignored list | Skip |
| 2 | Addressed to the account's filebot address | Handle as a document-filing reply, stop |
| 3 | Message is outbound (sent by the user) | Hand to reply tracking (`handleOutboundMessage`), stop |
| 4 | Older than 24 hours (`MAX_WEBHOOK_MESSAGE_AGE_MS`) | Skip |
| 5 | Sender has `Newsletter.status = UNSUBSCRIBED` | Block the message in the mailbox, stop |
| 6 | (always) | Send a one-time-passcode push notification if the message is an OTP |
| 7 | Account has no AI access | Stop |
| 8 | `autoCategorizeSenders` is on and the sender has no category | Categorize the sender with AI, continue |
| 9 | An `ExecutedRule` already exists for this thread and message | Skip rules |
| 10 | Account has rules and AI access | Run rules |

After rules: file attachments if `filingEnabled` and `filingPrompt` are set, clear any follow-up label on the thread, and delete stale AI drafts for the thread (excluding the current message).

### Step 5 — Match rules (`utils/ai/choose-rule/match-rules.ts:83-211`)

1. **Cold-email check, on its own.** If the cold-email rule is enabled, a dedicated check runs first. If it says cold, that rule matches and nothing else is evaluated.
2. **Rules that need no model.** For every other rule:
   - calendar preset rule matches a calendar invite directly;
   - learned patterns (the rule's `Group` and its `GroupItem`s on FROM, SUBJECT or BODY, each either include or exclude);
   - static conditions `from`, `to`, `subject`, `body`, combined by `conditionalOperator` (AND or OR).
3. **AI candidates.** A rule with `instructions` that static checks could not settle becomes a candidate.
4. If a learned pattern matched, AI candidates are dropped.
5. **Decision model (optional).** If one is configured for the account it may choose; on error or deferral, fall through.
6. **LLM choice** (`ai-choose-rule.ts:29`). The model receives the email, the candidate rules' plain-English instructions and past classification corrections for this sender. It returns one rule, or several when `multiRuleSelectionEnabled` is on.

### Step 6 — Conversation status (`utils/ai/choose-rule/run-rules.ts`, `utils/reply-tracker/handle-conversation-status.ts`)

The four conversation rules `TO_REPLY`, `FYI`, `AWAITING_REPLY` and `ACTIONED` are presented to the matcher as a single meta-rule. If it matches, a further AI step decides which of the four applies. A thread that already had a conversation rule keeps being tracked on later messages. `TO_REPLY` maps to thread tracker `NEEDS_REPLY`; `AWAITING_REPLY` maps to `AWAITING`.

### Step 7 — Fill action content (`utils/ai/choose-rule/choose-args.ts:57`)

A second AI call generates only the fields the chosen rule's actions need: a draft reply body, or the `{{...}}` template variables inside an action's fields. Draft-email actions are limited across matched rules so one message does not produce competing drafts.

### Step 8 — Execute (`utils/ai/choose-rule/run-rules.ts:373-640`, `execute.ts:38-205`)

1. Actions blocked for low-trust static `from` matches are removed. If nothing remains, an `ExecutedRule` with status `SKIPPED` is stored.
2. Actions are split into immediate and delayed (`delayInMinutes > 0` and the type is delayable).
3. An `ExecutedRule` row is created with the reason and match metadata.
4. Delayed actions go to the scheduler (section 7).
5. Immediate actions run in order through the `EmailProvider`.
6. Each action is recorded as `SUCCEEDED`, `SKIPPED` or `FAILED`.
7. If any action failed, the rule's status becomes `ERROR`; otherwise `APPLIED`.

Automated archive is skipped for protected company senders.

---

## 5. Rules and Actions

### 5.1 Anatomy of a rule (`model Rule`)

| Field | Meaning |
|---|---|
| `name` | Unique per email account |
| `enabled` | Default `true` |
| `instructions` | Plain-English condition for the AI |
| `from`, `to`, `subject`, `body` | Static conditions |
| `conditionalOperator` | `AND` (default) or `OR` |
| `groupId` | Link to learned patterns |
| `systemType` | Marks a built-in rule; one per type per account |
| `runOnThreads` | Default `false`: runs only on individual emails |
| `actions` | One or more `Action` rows |

### 5.2 Built-in rule types (`enum SystemType`)

`TO_REPLY`, `FYI`, `AWAITING_REPLY`, `ACTIONED`, `COLD_EMAIL`, `NEWSLETTER`, `MARKETING`, `CALENDAR`, `RECEIPT`, `NOTIFICATION`, `OTP`

### 5.3 Action types (`enum ActionType`, dispatch in `utils/ai/actions.ts:61-127`)

| Type | Effect |
|---|---|
| `ARCHIVE` | Archive the thread |
| `LABEL` | Apply a label (Gmail label ID or Outlook category ID is the source of truth) |
| `DRAFT_EMAIL` | Create a draft reply in the mailbox; the draft ID is stored |
| `REPLY` | Send a reply |
| `SEND_EMAIL` | Send a new email |
| `FORWARD` | Forward the message |
| `MARK_SPAM` | Mark as spam |
| `MARK_READ` | Mark as read |
| `STAR` | Star |
| `DELETE` | Delete |
| `MOVE_FOLDER` | Move to a folder |
| `CALL_WEBHOOK` | POST to a URL |
| `DIGEST` | Add to the digest email |
| `DRAFT_MESSAGING_CHANNEL` | Send a draft for approval to Slack, Teams or Telegram |
| `NOTIFY_MESSAGING_CHANNEL` | Notify a messaging channel |
| `NOTIFY_SENDER` | Notification sent from Inbox Zero, not the user's address; cold-email rules only |
| `INTEGRATION` | Call a tool on a connected MCP integration |

Action fields: `label`, `labelId`, `subject`, `content`, `to`, `cc`, `bcc`, `url`, `folderName`, `folderId`, `delayInMinutes`, `staticAttachments`, `integrationName`, `integrationToolName`, `integrationArgs`, `messagingChannelId`.

### 5.4 Status values

| Enum | Values |
|---|---|
| `ExecutedRuleStatus` | `APPLIED`, `APPLYING`, `SKIPPED`, `ERROR` (`REJECTED` and `PENDING` are deprecated, historical only) |
| `ExecutedActionStatus` | `SUCCEEDED`, `FAILED`, `SKIPPED` |
| `ScheduledActionStatus` | `PENDING`, `EXECUTING`, `COMPLETED`, `FAILED`, `CANCELLED` |
| `NewsletterStatus` | `APPROVED`, `UNSUBSCRIBED`, `AUTO_ARCHIVED` |
| `GroupItemType` | `FROM`, `SUBJECT`, `BODY` |
| `GroupItemSource` | `AI`, `USER`, `LABEL_REMOVED`, `LABEL_ADDED` |
| `MessagingProvider` | `SLACK`, `TEAMS`, `TELEGRAM` |

### 5.5 How it learns

- When the AI matches a rule, sender-pattern analysis may add a `GroupItem`, so future mail from that sender matches without a model call.
- When the user adds or removes a label in their mail client, that is recorded as a pattern with source `LABEL_ADDED` or `LABEL_REMOVED` (`utils/webhook/google/process-label-added-event.ts`, `process-label-removed-event.ts`).
- `ClassificationFeedback` rows are passed to the rule-choosing prompt for the same sender.

---

## 6. AI Layer

### 6.1 Model selection (`utils/llms/model.ts:72-95`)

- If the user saved their own API key, their provider and model are used with no fallbacks.
- Otherwise the deployment's configured chain is used: the first valid `provider:model` entry is primary, later entries are fallbacks.

### 6.2 Model roles

| Role | Env var | Falls back to |
|---|---|---|
| `default` | `DEFAULT_LLMS` | — |
| `economy` | `ECONOMY_LLMS` | `default` |
| `chat` | `CHAT_LLMS` | `default` |
| `draft` | `DRAFT_LLMS` | `default` |
| `nano` | `NANO_LLMS` | `economy`, then `default` |

Each env var is an ordered, comma-separated `provider:model` list.

### 6.3 Where AI is called

Named use cases in `utils/llms/use-cases.ts` include: assistant chat, categorize sender, clean inbox, compose autocomplete, detect recurring pattern, digest email summary, document filing, draft reply, draft follow-up, draft attachment selection, knowledge extraction, learned writing-style compaction, chat compaction, chat memory extraction, meeting briefing, MCP agent, and the email-report family.

### 6.4 Prompt and tool rules (`AGENTS.md`)

- Fix general failure modes; no keyword or phrase blacklists, because the product works across languages.
- Never gate behaviour on ad hoc keyword matching of user text; use structured state.
- Per-tool guidance lives in the tool description; only cross-cutting policy lives in the system prompt.
- Model-facing schemas stay flat and portable across providers.

---

## 7. Background Work

### 7.1 Queue backend selection (`utils/queue/backend.ts`, `dispatch.ts`)

1. If Vercel Queue dispatch is enabled, send there. On failure, continue below.
2. `QUEUE_BACKEND` if set: `bullmq`, `internal` or `qstash`.
3. Otherwise `qstash` if `QSTASH_TOKEN` is set.
4. Otherwise `internal` (HTTP call back into the app).

`bullmq` requires `REDIS_URL`; without it the call falls through to QStash/internal.

### 7.2 Delayed actions (`utils/scheduled-actions/scheduler.ts`)

A `ScheduledAction` row is stored and a message is published with an absolute `notBefore` time. When due, the queue calls `/api/scheduled-actions/execute`, which runs the same action function as the immediate path. A cron sweep (`/api/cron/scheduled-actions`) picks up anything missed.

### 7.3 Cron schedule (`apps/web/vercel.json`)

| Path | Schedule (UTC cron) | Purpose |
|---|---|---|
| `/api/cron/scheduled-actions` | `* * * * *` | Run due delayed actions |
| `/api/watch/all` | `0 * * * *` | Renew mailbox push subscriptions |
| `/api/resend/digest/all` | `*/5 * * * *` | Send digest emails |
| `/api/meeting-recorder/schedule` | `*/5 * * * *` | Schedule meeting recordings |
| `/api/cron/bulk-inbox-action-recovery` | `*/10 * * * *` | Recover stuck bulk jobs |
| `/api/meeting-briefs` | `*/15 * * * *` | Pre-meeting briefings |
| `/api/cron/automation-jobs` | `*/15 * * * *` | Automation jobs |
| `/api/follow-up-reminders` | `0 * * * *` | Follow-up reminders |
| `/api/cron/reasoning-retention` | `0 3 * * *` | Retention cleanup |
| `/api/cron/mobile-push-retention` | `30 3 * * *` | Retention cleanup |
| `/api/cron/email-send-operation-retention` | `45 3 * * *` | Retention cleanup |
| `/api/cron/draft-cleanup` | `0 4 * * *` | Delete stale AI drafts |
| `/api/cron/indexnow` | `30 6 * * *` | Search-engine ping |
| `/api/resend/inbox-health/all` | `0 8 * * *` | Inbox health email |
| `/api/resend/summary/all` | `0 9 * * 1` | Weekly summary email |

### 7.4 Queue topics on Vercel

`follow-up-reminders-account`, `ai-digest`, `automation-jobs-execute`, `meeting-recorder-transcript`, `meeting-recorder-process`, `bulk-inbox-action-process`, `resend-digest`, `resend-summary` (max 5 deliveries), `stripe-invoice-email`, `draft-cleanup` (max 3 deliveries), `resend-inbox-health`. All retry after 60 seconds.

---

## 8. Data Model (`apps/web/prisma/schema.prisma`)

PostgreSQL, 95 models. The ones that carry the core loop:

| Model | Holds |
|---|---|
| `User`, `Account`, `Session` | Identity and OAuth tokens |
| `EmailAccount` | One connected mailbox: sync pointer (`lastSyncedHistoryId`), watch expiry, writing style, signature, feature toggles |
| `Rule`, `Action` | The user's automation |
| `Group`, `GroupItem` | Learned patterns per rule |
| `ExecutedRule`, `ExecutedAction` | Audit trail of every run and every action |
| `ScheduledAction` | Delayed actions |
| `Newsletter` | Per-sender state: approved, unsubscribed, auto-archived, category |
| `ThreadTracker` | Reply Zero tracking: `AWAITING`, `NEEDS_REPLY`, `NEEDS_ACTION` |
| `ClassificationFeedback` | User corrections fed back to the model |
| `Chat`, `ChatMessage`, `ChatMemory` | Assistant conversations |
| `Premium`, `Payment` | Billing and entitlements |
| `Digest`, `DigestItem` | Digest emails |
| `MessagingChannel`, `MessagingRoute` | Slack, Teams, Telegram |
| `McpIntegration`, `McpConnection`, `McpTool` | Connected tools |
| `CalendarConnection`, `DriveConnection`, `MeetingBriefing`, `DocumentFiling` | Calendar, drive, briefs, filing |
| `Organization`, `Member`, `OrganizationRule` | Teams and shared rules |

Selected `EmailAccount` defaults: `autoCategorizeSenders` false, `multiRuleSelectionEnabled` false, `draftCleanupDays` 14, `meetingBriefingsMinutesBefore` 240, `statsEmailFrequency` WEEKLY, `summaryEmailFrequency` WEEKLY, `filingEnabled` false, `followUpAutoDraftEnabled` false.

Plan tiers (`enum PremiumTier`): `BASIC_MONTHLY`, `BASIC_ANNUALLY`, `PRO_MONTHLY`, `PRO_ANNUALLY`, `STARTER_MONTHLY`, `STARTER_ANNUALLY`, `PLUS_MONTHLY`, `PLUS_ANNUALLY`, `PROFESSIONAL_MONTHLY`, `PROFESSIONAL_ANNUALLY`, `COPILOT_MONTHLY`, `LIFETIME`.

---

## 9. Design Tokens (app UI)

From `apps/web/styles/globals.css` and `apps/web/tailwind.config.js`. Colours are HSL triplets consumed as `hsl(var(--token))`.

### 9.1 Light theme (`:root`)

| Token | Value |
|---|---|
| `--background` | `0 0% 100%` |
| `--foreground` | `222.2 47.4% 11.2%` |
| `--muted` | `210 40% 96.1%` |
| `--muted-foreground` | `215.4 16.3% 46.9%` |
| `--card` / `--popover` | `0 0% 100%` |
| `--border` / `--input` | `214.3 31.8% 91.4%` |
| `--border-strong` | `212.7 26.8% 83.9%` |
| `--primary` | `222.2 47.4% 11.2%` |
| `--primary-foreground` | `210 40% 98%` |
| `--secondary` / `--accent` | `210 40% 96.1%` |
| `--destructive` | `0 100% 50%` |
| `--ring` | `215 20.2% 65.1%` |
| `--radius` | `0.5rem` |
| `--sidebar-background` | `0 0% 98%` |
| `--sidebar-border` | `220 13% 91%` |
| `--sidebar-ring` | `217.2 91.2% 59.8%` |
| `--chart-1` … `--chart-5` | `oklch(0.75 0.15 250)`, `oklch(0.65 0.18 250)`, `oklch(0.55 0.2 250)`, `oklch(0.45 0.22 250)`, `oklch(0.35 0.18 250)` |

### 9.2 Dark theme (`.dark`)

| Token | Value | Hex noted in source |
|---|---|---|
| `--background` | `220 7% 16%` | `#26282C` |
| `--foreground` | `220 8% 92%` | `#E9EAEC` |
| `--card` / `--popover` | `220 7% 19%` | `#2D2F34` |
| `--secondary` / `--accent` | `220 7% 24%` | `#393C41` |
| `--muted` | `220 7% 21%` | `#323439` |
| `--muted-foreground` | `220 5% 62%` | `#999CA3` |
| `--border` / `--input` | `220 6% 22%` | `#35373B` |
| `--border-strong` | `220 6% 28%` | `#43464C` |
| `--sidebar-background` | `220 7% 14%` | `#212326` |
| `--primary` | `0 0% 98%` | |
| `--destructive` | `0 62.8% 30.6%` | |

### 9.3 Mail route palette (`[data-theme="mail"]`, light)

| Token | Value | Hex noted in source |
|---|---|---|
| `--background` | `0 0% 99.2%` | `#FDFDFD` |
| `--foreground` | `0 0% 14.1%` | `#242424` |
| `--muted` | `0 0% 96.5%` | `#F6F6F6` |
| `--muted-foreground` | `0 0% 51.8%` | `#848484` |
| `--border` | `0 0% 93.7%` | `#EFEFEF` |
| `--border-strong` | `0 0% 90.2%` | `#E6E6E6` |
| `--primary` / `--ring` | `221.2 83.2% 53.3%` | `#2563EB` |
| `--sidebar-background` | `0 0% 98.4%` | `#FBFBFB` |
| `--sidebar-foreground` | `0 0% 32.2%` | `#525252` |

Mail dark accent: `--primary` `213.1 93.9% 67.8%` (`#60A5FA`), `--destructive` `0 90.6% 70.8%` (`#F87171`).

### 9.4 Typography and layout

| Item | Value |
|---|---|
| Body font | Geist via `next/font/google`, CSS variable `--font-geist`, Tailwind `font-sans` |
| Title font | Aeonik Medium, self-hosted `styles/aeonik-medium.woff`, variable `--font-title`, Tailwind `font-title`; only loaded when `NEXT_PUBLIC_USE_AEONIK_FONT` is set |
| Extra family | `font-inter` → `--font-inter` |
| Body class | `h-full … font-sans antialiased` |
| Dark mode | Tailwind `darkMode: ["class"]` |
| Container | centred, padding `2rem`, `2xl` max-width `1400px` |
| Easing | `back-out`: `cubic-bezier(0.175, 0.885, 0.32, 2.2)` |

Aeonik is a commercial typeface; a rebuild needs its own licence or a substitute.

### 9.5 Animations

| Name | Definition |
|---|---|
| `accordion-down` / `accordion-up` | height 0 ↔ `var(--radix-accordion-content-height)`, `0.2s ease-out` |
| `collapsible-down` / `collapsible-up` | height 0 ↔ `var(--radix-collapsible-content-height)`, `0.15s ease-out` |
| `marquee` | `translateX(0)` → `translateX(calc(-200% - var(--gap)))`, `var(--duration) linear infinite` |
| `hero-rise` | `hero-reveal 0.4s ease-out both` |
| `hero-word` | `hero-reveal 0.6s ease-out both` |
| `hero-reveal` keyframes | from `opacity 0; translateY(6px); blur(6px)` to `opacity 1; translateY(0); blur(0)` |

---

## 10. Third-Party Integrations

| Service | Used for | Entry point |
|---|---|---|
| Google (Gmail, Pub/Sub, Calendar, Drive) | Mailbox, push, calendar, filing | `app/api/google/` |
| Microsoft Graph (Outlook, OneDrive) | Mailbox, push, filing | `app/api/outlook/` |
| LLM providers | All AI calls | `utils/llms/` |
| Upstash QStash and Redis | Queue and cache (hosted) | `utils/upstash/`, `utils/redis/` |
| Stripe, Lemon Squeezy, Apple | Billing webhooks | `app/api/stripe/`, `app/api/lemon-squeezy/`, `app/api/apple/` |
| Slack, Telegram, Teams | Chat with the assistant, notifications | `app/api/slack/`, `app/api/telegram/`, `app/api/teams/` |
| Resend, Loops | Transactional and product email | `app/api/resend/`, `app/api/loops/` |
| Recall | Meeting recording | `app/api/recall/`, `app/api/meeting-recorder/` |
| Sentry, PostHog, Tinybird | Errors and analytics | `instrumentation.ts`, `packages/tinybird*` |
| MCP | Outbound tool integrations and an inbound MCP server | `app/api/mcp/`, `app/api/mcp-server/` |

---

## 11. Configuration (`apps/web/env.ts`)

### 11.1 Required

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth |
| `GOOGLE_PUBSUB_TOPIC_NAME` | Gmail push topic |
| `EMAIL_ENCRYPT_SECRET`, `EMAIL_ENCRYPT_SALT` | Encrypt stored tokens |
| `INTERNAL_API_KEY` | Auth for internal app-to-app calls |
| `NEXT_PUBLIC_BASE_URL` | Public URL of the app |
| `DEFAULT_LLMS` | Ordered `provider:model` chain (older `DEFAULT_LLM_PROVIDER` / `DEFAULT_LLM_MODEL` are converted at startup) |

### 11.2 Notable optional

| Variable | Purpose |
|---|---|
| `GOOGLE_PUBSUB_VERIFICATION_TOKEN` | Webhook token. Unset returns 503; empty string disables the check for deployments authenticated upstream |
| `ECONOMY_LLMS`, `CHAT_LLMS`, `NANO_LLMS`, `DRAFT_LLMS` | Per-role model chains |
| `QUEUE_BACKEND` | `bullmq`, `internal` or `qstash` |
| `QSTASH_TOKEN`, `REDIS_URL` | Queue backends |
| `UNSUBSCRIBE_WORKER_URL` | Enables the browser unsubscribe worker |
| `OPENAI_ZERO_DATA_RETENTION` | Disables response storage on OpenAI calls |
| `NEXT_PUBLIC_USE_AEONIK_FONT` | Loads the Aeonik title font |

---

## 12. Running It

### 12.1 Self-host (`README.md`)

Prerequisites: Docker and Node.js v24+.

```bash
npx @inbox-zero/cli setup
```

```bash
npx @inbox-zero/cli start
```

Then open `http://localhost:3000`.

### 12.2 Local development

Prerequisites: macOS or Linux (WSL on Windows), Node.js v24, the pinned pnpm, and either Docker Compose or native PostgreSQL and Redis.

```bash
git clone https://github.com/elie222/inbox-zero.git
```

```bash
cd inbox-zero
```

```bash
pnpm install
```

```bash
pnpm local:start
```

### 12.3 Docker Compose services (`docker-compose.yml`)

| Service | Image |
|---|---|
| `db` | `postgres:16` |
| `redis` | `redis:7` |
| `serverless-redis-http` | `hiett/serverless-redis-http:latest` |
| `web` | `ghcr.io/elie222/inbox-zero:latest` |
| `worker` | `ghcr.io/elie222/inbox-zero:latest` |
| `cron` | `alpine:latest` |

### 12.4 Commands (`AGENTS.md`)

| Task | Command |
|---|---|
| Develop | `pnpm dev` |
| Build (runs database migrations) | `pnpm build` |
| Type/build check without migrating | `pnpm --filter inbox-zero-ai build:ci` |
| Lint | `pnpm lint` |
| Tests | `pnpm test` |
| AI evals | `pnpm --filter inbox-zero-ai test-ai` |
| Regenerate Prisma client | `pnpm --filter inbox-zero-ai exec prisma generate` |

### 12.5 Known caveats

- `pnpm install` runs `clone-marketing.sh` as a postinstall step.
- The web build runs `prisma migrate deploy`; do not use it only to validate.
- Root `tsc --noEmit` is not a supported check in this monorepo.

---

## 13. Structural Notes (static analysis)

Archify's code analysis covered 2,773 TypeScript files, 11,373 file dependencies and 12,545 functions across 40 modules (tests and generated code excluded). It reported 483 findings: 445 complex functions, 20 concentration, 11 internal imports, 5 module cycles and 2 import cycles. The largest import cycle spans 16 files in `apps/web/utils` around `ai/draft-cleanup.ts`, `email/provider-health.ts` and `auth/cleanup-invalid-tokens.ts`. These are static signals, not proven runtime faults.

---

## 14. Gaps in This Spec

- Page-by-page screen layouts and copy are not documented; this spec covers how the system works, not a pixel inventory of every screen.
- Prompt texts are not reproduced.
- The premium entitlement rules (`utils/premium`) and billing flows in `ee/` are named but not detailed.
- The mail-client engine (`packages/mail-*`) is summarised from its package descriptions and `docs/mail-packages.md` only.
- Nothing here was verified against a running instance.
