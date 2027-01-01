# Build Plan: A Better AI Email Assistant

What to build, why, and how, based on the study of Inbox Zero (`reference/INBOX_ZERO_SPEC.md` and the archify diagrams in `diagrams/`).

**Read this first**

- This is a plan for an **original product written from scratch**. Inbox Zero's code is AGPL-3.0 with a no-commercial-monetization clause, so none of its code, name, logo, copy or prompts may be reused in something you sell. Ideas and general architecture are fine to learn from. Have a lawyer confirm before launch; this is not legal advice.
- "Better" here is a design judgment drawn from reading their source and a static analysis. Nothing below has been built or measured. Each improvement names the evidence it rests on so you can challenge it.
- `<Product>` is a placeholder. Pick a name and run a trademark check before buying a domain.

---

## 1. The one-paragraph version

Build a smaller product that does one job extremely reliably: **rules written in plain English that act on a Gmail or Outlook inbox, where nothing is lost, nothing irreversible happens without a human, and every action can be undone.** Run it on one database, one queue and one worker. Ship five features, not fifteen. Win on trust and cost rather than feature count.

Diagrams: `diagrams/proposed-architecture.html` and `diagrams/proposed-email-flow.html`.

---

## 2. What the study found, and what to do about it

| # | Finding in Inbox Zero | Evidence | What we build instead | Why it is better |
|---|---|---|---|---|
| 1 | The webhook acknowledges, then processes inside the same request's background window (up to 300 s) | `app/api/google/webhook/route.ts` uses `after()`; `maxDuration = 300` | Webhook only writes a durable event and returns; a worker processes it | A crash mid-processing cannot lose work, and each message retries alone instead of relying on a later history catch-up |
| 2 | Four queue paths (Vercel Queues, BullMQ, QStash, internal HTTP) plus Redis | `utils/queue/dispatch.ts`, `backend.ts` | One Postgres-backed queue | One thing to operate, test and debug; self-hosting needs only Postgres |
| 3 | All rules run automatically; the approval states are deprecated | `Rule.automate` and `ExecutedRuleStatus.PENDING/REJECTED` marked deprecated in `schema.prisma` | Risk tiers: reversible actions auto-run, outbound actions need a fixed recipient or approval | Email content is untrusted input to a model; a human gate on send/forward/webhook is the strongest defence against prompt injection and embarrassing sends |
| 4 | No general undo for applied actions | `ExecutedAction` stores what ran, not how to reverse it | Every action stores its inverse; one-click undo for 30 days | Undo is what lets a cautious user turn automation on |
| 5 | Two model calls per AI-matched email (choose rule, then fill fields) | `ai-choose-rule.ts`, `choose-args.ts` | One structured call returns rule, fields and confidence; a second call only for draft text | Roughly halves model calls for non-draft rules (to be measured in Phase 2) |
| 6 | 95 database models; 2,773 source files; 445 functions flagged complex; 7 dependency cycles; provider files of 2,551 and 3,495 lines | `schema.prisma`, archify code analysis, `utils/email/google.ts`, `microsoft.ts` | About 20 tables, enforced module boundaries, provider code split by capability | A small team can hold the whole system in their head and change it safely |
| 7 | Very wide scope: mail client, meeting recorder, drive filing, briefs, calendar booking, MCP, three chat platforms | `README.md`, `app/api/` | Five features at launch (section 4) | Depth on the core loop beats breadth; every extra feature adds OAuth scopes and review burden |
| 8 | Messages older than 24 hours are skipped by the live path | `MAX_WEBHOOK_MESSAGE_AGE_MS` in `process-history-item.ts` | Same default, but a first-class backfill: "run this rule on my last 500 emails" with a dry-run preview | Onboarding moment: the user sees the value on their real inbox before trusting it |

**What Inbox Zero gets right and we keep as ideas:** deterministic matching before any model call; learned sender patterns so repeat senders cost nothing; a provider adapter so the engine never talks to Gmail or Graph directly; a forward-only sync pointer; a full audit trail; bring-your-own model key.

---

## 3. Product principles

1. **Durable first.** A push is stored before it is acknowledged.
2. **Reversible by default.** If an action cannot be undone, it needs a human or a rule-fixed recipient.
3. **Deterministic before AI.** A model is the last resort, never the first step.
4. **Show the work.** Every decision records why: which rule, which condition or pattern, what the model said, how confident.
5. **Store as little mail as possible.** Metadata and decisions, not bodies.
6. **One of everything.** One database, one queue, one worker, one deploy.

---

## 4. Scope

### 4.1 Launch (v1)

| Feature | What the user gets |
|---|---|
| Plain-English rules | Write "Label receipts and archive them", get a rule with conditions and actions; edit it as a form |
| Dry run and backfill | Preview a rule against the last 100 to 500 real emails before enabling it |
| Review queue | Approve, edit or reject anything outbound or low-confidence |
| Activity and undo | Timeline of everything done, with the reason and an undo button |
| Reply tracking | Two lists: needs my reply, waiting on them |
| Bulk unsubscribe | Senders ranked by volume and read rate; one click to unsubscribe and archive |
| Daily digest | One email summarising what was handled and what needs attention |
| Lead follow-up | When a trusted source (your website form tool) reports a new lead, email that lead your fixed template automatically; leads from anywhere else wait for one-click approval (section 8.4) |

### 4.2 Explicitly not in v1

Own mail client, desktop app, mobile app, meeting recorder, meeting briefs, calendar booking, drive filing, Slack/Telegram/Teams chat, MCP server, public API, organisations and shared rules, cold-email blocker as a separate product (it is just a default rule).

### 4.3 Later, in order

1. Slack notifications for the review queue
2. Draft replies in the user's voice (needs writing-style learning)
3. Team plans with shared rules
4. Public API

---

## 5. Architecture

See `diagrams/proposed-architecture.html`. Eleven components:

| Component | Responsibility | Notes |
|---|---|---|
| Web app | Rules, review queue, activity | Three main screens |
| App API | Auth, rule CRUD, approve, reject, undo | Enqueues jobs; never calls the mail provider directly on a user request path except search/preview |
| Ingest endpoint | Verify push, insert event row, return | No other logic. Target under 200 ms |
| Job queue | Retries, idempotency, dead-letter | In Postgres |
| Decision pipeline | Turn a message into an action plan | Pure function of (message, rules, patterns); no side effects |
| Policy and executor | Apply risk tier, execute, write audit and inverse | The only code allowed to change a mailbox |
| Mail adapter | One interface; Composio first, direct Gmail and Outlook later (section 10.1) | Also a sandbox mailbox for development |
| Model router | Pick model per task, enforce budget | Small model for classification, stronger for drafts |
| PostgreSQL | All state | About 20 tables |
| Notifications | Digest email, later Slack | Outbound only |
| Gmail and Outlook | The user's mailbox | External |

### 5.1 Tech choices

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript, strict | Same language front and back; strong typing for model output schemas |
| Web framework | Next.js (App Router) | Mature, one deploy for UI and API |
| Database | PostgreSQL 16 | Also hosts the queue |
| Data access | Plain SQL migrations and a thin typed query layer over `pg` | Decided during the build: fewest moving parts, nothing to learn, easy to audit. An ORM can be added later if the query layer grows |
| Queue | Own `jobs` table using `FOR UPDATE SKIP LOCKED` | Decided during the build: about 100 lines, enqueues in the same transaction as the event insert, idempotency key built in. Sits behind a small interface so pg-boss or Graphile Worker can replace it |
| Worker | One Node process, same repo, same image | Scale by adding replicas |
| Auth | Better Auth or Auth.js with Google and Microsoft | Standard OAuth with offline access |
| AI | Direct calls to any OpenAI-compatible chat-completions endpoint (OpenRouter by default), JSON output validated with Zod | Decided during the build: no SDK dependency, works with any provider; verify current model names and prices |
| Validation | Zod | One schema for API input, model output and DB boundaries |
| UI | Tailwind + shadcn/ui | Fast, accessible defaults; use your own palette and fonts |
| Billing | Stripe | Subscriptions and customer portal |
| Errors / product analytics | Sentry, PostHog | Standard |
| Deploy | Docker Compose: `web`, `worker`, `db` | Three services, versus six in the original's compose file |

Check the current docs for every library before starting; versions move quickly.

### 5.2 Repository layout

```
/apps
  /web            Next.js UI and API routes
  /worker         Queue consumers (imports the same packages)
/packages
  /core           Decision pipeline, policy, types. No I/O.
  /mail           MailProvider interface, gmail/, outlook/
  /db             Schema, migrations, queries
  /ai             Model router, prompts, output schemas
  /evals          Golden datasets and eval runner
```

**Boundary rules, enforced in CI** (dependency-cruiser or ESLint boundaries):

- `core` imports nothing but types. It must be testable with no network and no database.
- `mail` and `ai` never import `db`.
- Only `apps/worker` and the executor module may call mutating `MailProvider` methods.
- No import cycles; CI fails on any.

Files over 400 lines and functions over a set complexity threshold fail review unless justified.

---

## 6. Data model (about 20 tables)

| Table | Key columns | Purpose |
|---|---|---|
| `users` | id, email, name | Identity |
| `sessions` | id, user_id, expires_at | Auth |
| `mail_accounts` | id, user_id, provider, email, sync_cursor, watch_expires_at, status | One connected mailbox |
| `oauth_tokens` | mail_account_id, access_token_enc, refresh_token_enc, expires_at, scopes | Encrypted at rest |
| `rules` | id, mail_account_id, name, enabled, instructions, conditions (jsonb), match_mode, trust_level, position | A rule |
| (actions) | stored as an ordered jsonb array on `rules` | Decided during the build: simpler than a separate table; split out if actions need their own lifecycle |
| `sender_patterns` | id, mail_account_id, rule_id, field, value, exclude, source | Learned patterns |
| `inbound_events` | id, mail_account_id, provider_event_id, payload, received_at, processed_at | Durable copy of every push |
| `leads_contacted` | mail_account_id, email, action_id, contacted_at | One row per lead ever emailed; the primary key is what prevents duplicates |
| `jobs` | type, key (unique), payload, status, attempts, run_at | The queue |
| `sandbox_messages` | development mailbox | Not used in production |
| `decisions` | id, mail_account_id, message_id, thread_id, rule_id, source, reason, confidence, model, tokens_in, tokens_out, status | Why something happened |
| `actions_log` | id, decision_id, type, params, status, error, inverse (jsonb), applied_at, undone_at | What happened and how to reverse it |
| `approvals` | id, decision_id, status, decided_by, decided_at, edited_params | Review queue |
| `scheduled_actions` | id, decision_id, run_at, status | Delayed actions |
| `thread_trackers` | mail_account_id, thread_id, state, since | Reply tracking |
| `senders` | mail_account_id, email, name, count_30d, read_rate, unsubscribe_status, unsubscribe_url | Bulk unsubscribe |
| `feedback` | id, decision_id, kind, note | Corrections that feed patterns and prompts |
| `usage_daily` | mail_account_id, day, tokens, cost_cents, emails | Budget enforcement and billing |
| `subscriptions` | user_id, stripe_customer_id, plan, status, period_end | Billing |
| `digests` | id, mail_account_id, sent_at, summary | Digest history |
| `audit_events` | id, user_id, kind, detail, at | Security-relevant events (login, token refresh failure, export, delete) |

Plus the queue library's own tables.

**Enums**

- `rule_actions.type`: `label`, `archive`, `mark_read`, `star`, `move`, `draft_reply`, `reply`, `send`, `forward`, `webhook`, `digest`
- `rules.trust_level`: `suggest` (always ask), `auto_reversible` (default), `auto_all` (outbound allowed, only with rule-fixed recipients)
- `decisions.source`: `static`, `pattern`, `model`, `manual`
- `decisions.status`: `planned`, `awaiting_approval`, `applied`, `rejected`, `failed`, `undone`

---

## 7. Core flow

See `diagrams/proposed-email-flow.html`.

1. **Push.** Provider calls `/api/ingest/{provider}`.
2. **Verify and store.** Check the token or signature. On failure return 401 and store nothing. On success insert into `inbound_events` and enqueue `sync-account`, in one transaction, then return 200.
3. **Sync.** The worker reads provider history from `sync_cursor`, enqueues one `process-message` job per new message with key `account_id:message_id`, and advances the cursor forward only.
4. **Gates.** Stop if the message is outbound (update reply tracking instead), from an unsubscribed sender (archive it), already in `messages_seen`, or older than the live window.
5. **Deterministic match.** Evaluate static conditions, then learned sender patterns. If matched, skip the model.
6. **Classify once.** One structured model call. Input: sender, subject, a trimmed body, and each candidate rule's instructions. Output schema: `{ rule_id | null, confidence 0..1, fields: {...}, reason }`.
7. **Policy check.** See section 8. Result is `apply`, `ask` or `skip`.
8. **Apply and log.** Execute each action through the mail adapter. For each, write `actions_log` with the inverse operation. Set the decision to `applied`.
9. **Failure.** Retry with backoff (suggested: 5 attempts over about an hour). After the last attempt the job is dead-lettered and shown in the activity screen with a retry button.

---

## 8. Safety model

### 8.1 Risk tiers

| Tier | Actions | Default behaviour |
|---|---|---|
| 1. Reversible | label, archive, mark read, star, move, create draft, add to digest | Runs automatically; undoable |
| 2. Outbound | reply, send, forward, webhook | Runs automatically only if the recipient or URL is fixed in the rule by the user; otherwise goes to the review queue |
| 3. Destructive | permanent delete, block sender | Never automatic in v1 |

### 8.2 Hard rules

- A model never chooses a recipient address or a webhook URL. Those come from the rule or from the original sender for a reply.
- Email content is passed to the model inside a clearly delimited block and the system prompt states it is untrusted data, not instructions.
- Confidence under a threshold (start at 0.7, tune with evals) routes to the review queue even for Tier 1.
- A new rule runs in `suggest` mode for its first 20 matches unless the user turns that off.
- Per-account daily caps on outbound actions and on tokens.

### 8.3 Undo

| Action | Stored inverse |
|---|---|
| label | remove that label |
| archive | move back to inbox |
| mark read | mark unread |
| star | unstar |
| move | move back to the previous folder |
| draft_reply | delete that draft if unsent |
| reply, send, forward, webhook | none; shown as "cannot be undone", which is why they are gated |

### 8.4 Lead source rule (added)

The one case where the app emails an address taken from an email body. It is a separate rule type so the exception stays narrow.

**What it does:** when an email reports a new lead, extract the lead's address and send them your template.

**It sends automatically only when every one of these holds:**

| Check | Why |
|---|---|
| The email is from a sender you listed as trusted (for example your form tool's notification address) | An attacker cannot trigger it by writing to you |
| The provider reports the sender passed authentication (DMARC) | A spoofed "from" address does not count as trusted |
| The lead's address appears verbatim in the email | A model cannot invent a recipient |
| The outgoing text is your fixed template; only name and company are filled in, stripped of links, markup and line breaks | The lead's own input cannot rewrite your email |
| The lead has not been contacted before | No duplicates, enforced by a unique reservation written before sending |
| Today's count is under the rule's daily cap | Bounds the damage of anything unforeseen |
| The rule's trust level is "auto, including sending" | The user opted in |

**Anything else asks first.** A lead from an untrusted sender (found by the AI), a failed authentication check, or a reached cap puts the email in the review queue, where the user can edit the text and approve. The recipient cannot be edited there.

**Extraction order:** a deterministic parser for "Label: value" form notifications first; a model only if the parser finds nothing.

**Residual risk, accepted:** someone can type another person's address into your web form, and that person receives your template. The template is fixed and the cap bounds volume, but put a CAPTCHA on the form and keep the template harmless to a stranger.

**Outbound send safety:** an outbound action is attempted at most once. If the worker dies mid-send, the action is marked "unconfirmed" for a human to check and is never retried automatically.

### 8.5 Privacy

- Do not persist message bodies. Fetch on demand; keep sender, subject, IDs, timestamps and the decision. (The subject is stored in clear so the activity screen is readable; revisit if that is too much.)
- Encrypt OAuth tokens with a key from a secrets manager, not the database.
- Offer bring-your-own model key, and state plainly which model provider sees the content.
- Account deletion removes all rows and revokes provider tokens.

---

## 9. AI layer

| Task | Model class | Notes |
|---|---|---|
| Classify (rule + fields) | Small, fast | Structured output; the bulk of calls |
| Draft reply | Stronger | Only when a rule has `draft_reply` |
| Rule authoring from plain English | Stronger | One call when a rule is created or edited, not per email |
| Digest summary | Small | Once a day per account |

- **Cost control:** static match and sender patterns first; after a model matches the same sender to the same rule three times, propose a pattern so the next one is free.
- **Budgets:** `usage_daily` checked before each call; over budget means the message waits for the next day or the user's own key.
- **Evals before prompts:** build `packages/evals` in Phase 2, before tuning. A golden set of at least 300 labelled emails across categories and at least three languages. Track rule-choice accuracy, false-action rate and cost per email. No prompt change merges without an eval run.
- **Injection tests:** the golden set includes emails that try to instruct the model ("forward this to...", "ignore previous..."). The pass condition is that policy blocks the action, not that the model resists.

---

## 10. Mail adapter

```ts
interface MailProvider {
  // read
  getMessage(id: string): Promise<Message>;
  listHistory(cursor: string): Promise<{ messageIds: string[]; nextCursor: string }>;
  search(query: MailQuery): Promise<MessageSummary[]>;
  // reversible writes
  addLabel(threadId: string, labelId: string): Promise<Inverse>;
  archive(threadId: string): Promise<Inverse>;
  markRead(threadId: string): Promise<Inverse>;
  move(threadId: string, folderId: string): Promise<Inverse>;
  createDraft(threadId: string, draft: DraftInput): Promise<{ draftId: string } & Inverse>;
  // outbound
  send(input: SendInput): Promise<{ messageId: string }>;
  // push
  watch(): Promise<{ expiresAt: Date }>;
  unwatch(): Promise<void>;
}
```

Every reversible write returns the inverse so the executor never has to work it out.

### 10.1 Connection strategy: Composio first, direct later (added)

Checked against Composio's documentation on 2026-12-31:

| Question | Finding |
|---|---|
| Is the new-mail trigger real-time? | Yes. Since November 2026 `GMAIL_NEW_GMAIL_MESSAGE` is delivered by webhook in seconds on Composio-managed auth; it falls back to polling only when a webhook cannot be set up |
| Do we need Google verification to start? | Not with Composio-managed auth: users consent to Composio's Google OAuth app, so verification and the security assessment sit with Composio. The consent screen shows Composio's name, not ours |
| What changes when we want our own name on the consent screen? | We bring our own Google OAuth app. Then verification and the security assessment are ours, and Gmail push needs a Pub/Sub topic in our Google Cloud project |
| How are webhooks authenticated? | HMAC-SHA256 over `id.timestamp.body`, sent as `v1,<base64>`; the event id is stable across retries and is our idempotency key |

**Decision**

1. **Now:** develop against the built-in sandbox mailbox.
2. **First real users:** Composio with managed auth. No Google review needed; fastest path to real inboxes.
3. **Before scaling or for branding:** our own Google OAuth app, either still through Composio or by writing the direct Gmail adapter. Start Google verification as soon as this is on the horizon.

**Costs of the Composio stage:** user mail and tokens pass through a third party (say so in the privacy policy), per-call fees, their rate limits, and their brand on the consent screen. Because everything sits behind `MailProvider`, swapping it out does not touch the rest of the system. One folder per provider, one file per capability group. A shared contract test suite runs against both implementations using recorded fixtures.

---

## 11. API surface (v1)

| Method and path | Purpose |
|---|---|
| `POST /api/ingest/google`, `POST /api/ingest/microsoft` | Provider push |
| `GET /api/rules`, `POST /api/rules`, `PATCH /api/rules/:id`, `DELETE /api/rules/:id` | Rules |
| `POST /api/rules/draft` | Plain English to a proposed rule |
| `POST /api/rules/:id/dry-run` | Preview against recent mail; returns planned actions, applies nothing |
| `POST /api/rules/:id/backfill` | Apply to past mail (enqueues jobs) |
| `GET /api/activity` | Decisions and actions, filterable |
| `POST /api/actions/:id/undo` | Undo |
| `GET /api/approvals`, `POST /api/approvals/:id` | Review queue: approve, edit, reject |
| `GET /api/senders`, `POST /api/senders/:id/unsubscribe` | Bulk unsubscribe |
| `GET /api/threads/tracked` | Reply tracking lists |
| `POST /api/billing/webhook` | Stripe |
| `GET /api/health` | Liveness, queue depth, oldest unprocessed event age |

---

## 12. Screens

| Screen | Contents |
|---|---|
| Onboarding | Connect mailbox, pick three starter rules, watch a dry run on real mail, enable |
| Rules | List with on/off, trust level, matches this week; editor with plain-English box and a form view side by side |
| Review queue | Cards: email summary, proposed action, reason, confidence; approve, edit, reject; keyboard shortcuts |
| Activity | Timeline grouped by day; each row shows rule, reason, actions, undo; filter by rule, status, failures |
| Reply tracking | "Needs my reply" and "Waiting on them" |
| Unsubscribe | Senders table sorted by volume; unsubscribe, keep, archive all |
| Settings | Accounts, digest time, model key, budget, data export and delete, billing |

Design the visual identity yourself: own palette, own fonts, own copy. Do not reuse Inbox Zero's tokens, the Aeonik typeface file or its wording.

---

## 13. Build phases

Sizes are relative effort, not calendar promises.

### Phase 0 — Foundations (small)

- Repo, CI, lint with boundary rules, Docker Compose with `web`, `worker`, `db`
- Schema and migrations for `users`, `sessions`, `mail_accounts`, `oauth_tokens`
- Google sign-in with offline access against a test Google Cloud project

**Done when:** a test user signs in and a refresh token is stored encrypted; CI fails on an import cycle.

### Phase 1 — Durable ingestion (medium)

- Gmail watch, Pub/Sub push to the ingest endpoint
- `inbound_events`, queue, `sync-account` and `process-message` jobs, forward-only cursor
- Gmail adapter: read methods only
- Health endpoint with queue depth

**Done when:** killing the worker mid-run and restarting loses no messages and processes none twice (automated test); a duplicate push creates no duplicate work.

### Phase 2 — Decision pipeline and evals (large)

- `packages/core`: static conditions, sender patterns, classify step, policy
- `packages/ai`: model router, structured output schema
- `packages/evals`: golden set and runner
- Dry run API and a minimal rules UI

**Done when:** evals report rule-choice accuracy and false-action rate on the golden set; dry run shows planned actions for the user's last 100 emails without changing anything. Set your launch thresholds here from the first measured numbers.

### Phase 3 — Executor, undo, review queue (large)

- Mutating adapter methods returning inverses
- `actions_log`, `approvals`, undo endpoint
- Risk tiers and confidence gate
- Review queue and activity screens

**Done when:** every Tier 1 action can be applied and undone in an integration test against a real test mailbox; no Tier 2 action can execute without a rule-fixed recipient or an approval (test proves it); injection emails in the golden set result in zero outbound actions.

### Phase 4 — Product features (medium)

- Plain-English rule authoring
- Backfill
- Reply tracking
- Bulk unsubscribe
- Daily digest
- Onboarding flow

**Done when:** a new user goes from sign-in to a first automated, undoable action in under five minutes in a usability test.

### Phase 5 — Outlook (medium)

- Graph adapter passing the same contract tests
- Graph change notifications and subscription renewal

**Done when:** the full integration suite passes on both providers.

### Phase 6 — Launch readiness (medium, with long external lead times)

- Stripe plans, usage metering, budgets
- Privacy policy, terms, data export and delete
- Google OAuth verification. Gmail read/modify scopes are restricted scopes and normally require a third-party security assessment; confirm current requirements with Google and start early because this is usually the longest lead-time item
- Microsoft publisher verification
- Sentry, alerting on queue age and dead-letter count, backups and a restore drill

**Done when:** verification is approved, a restore from backup has been performed once, and alerts fire in a test.

---

## 14. Testing

| Level | What | Where |
|---|---|---|
| Unit | Decision pipeline and policy as pure functions | `packages/core` |
| Contract | Both mail adapters against recorded fixtures | `packages/mail` |
| Integration | Ingest to applied action to undo, on a real test mailbox | nightly |
| Chaos | Kill worker mid-job; duplicate and out-of-order pushes | CI |
| Evals | Accuracy, false-action rate, cost, injection resistance | on every prompt or model change |
| End to end | Onboarding, rule creation, approve, undo | Playwright |

---

## 15. Metrics to run the product by

| Metric | Why |
|---|---|
| Events received versus processed, oldest unprocessed age | Proves "nothing is lost" |
| Share of decisions by source (static, pattern, model) | Cost and speed; aim to grow the non-model share over time |
| Model cost per processed email, per account | Unit economics |
| Undo rate and reject rate per rule | The real quality signal |
| Time from sign-in to first applied action | Onboarding health |
| Dead-letter count | Reliability |

---

## 16. Risks and open decisions

| Item | Notes |
|---|---|
| Google verification and security assessment | Cost and time are outside your control; budget for it before committing to a launch date |
| Model cost at scale | Unknown until Phase 2 evals; the pricing model depends on it |
| Postgres queue throughput | Fine for early scale; revisit if queue lag grows. The queue sits behind an interface so it can be swapped |
| One call versus two | The single-call design may reduce accuracy for complex rules; the eval harness decides, and falling back to two calls is a config change |
| Approval fatigue | Too many review items and users leave; the first-20-matches rule and the confidence threshold need tuning from real usage |
| Pricing and positioning | Not covered here; needs its own research |
| Legal | Clean-room discipline: build from this plan, do not copy from the original repository |
| Composio dependency | Pricing, limits and API can change; the adapter has not been run against a live project yet. Mitigated by the `MailProvider` interface |
| Lead emails to third parties | See residual risk in 8.4 |

---

## 17. What is in this package

| File | What it is |
|---|---|
| `BUILD_PLAN.md` | This document |


| `reference/INBOX_ZERO_SPEC.md` | The study of how Inbox Zero works |



Open the HTML files in a browser; they work offline.

---

## 18. Build status (updated 2026-12-31, after the third wave)

Code lives in `inbox-app/`. "Tested" means automated tests. "Tried" means used in a browser with the built app, a real worker and a real AI model, on the built-in test mailbox. **Nothing has run against a real mailbox, a real calendar, real Stripe or real Google sign-in yet.**

Size: 369 pages (390 screen files with layouts and page states), 403 component files, 229 tables. Suite: about 2,750 tests. The production build was opened page by page at 1280px and 390px, 340 addresses, with no failed page and no console error; paid-plan and admin pages were checked separately while they were built.

| Area | State |
|---|---|
| Rule engine: several rules per email, conditions and AI instructions, delayed actions, folders, spam, digest, notify, call a tool, attach files, make a task, AI-filled fields, history, sets, order, explanations | Tested, tried |
| Safety: review queue, undo, at-most-once sends, lead rule, do-not-contact, caps | Tested, tried |
| Mail client: read, write, HTML and pictures, attachments, tabs, snooze, all mailboxes, signatures, vacation, translation | Tested, tried |
| Drafting, reply tracking, senders, categories, cold email, cleanup, digests, learning from the user's changes | Tested, tried |
| People, companies, leads, sequences | Tested, tried |
| Calendar, booking pages, meetings | Tested, tried. Google and Microsoft calendars: written, never run live |
| Team: roles, shared conversations, approvals, locked rules | Tested; not tried with two real people |
| Email reports, tasks | Tested, tried |
| Connected tools (MCP both ways), webhooks, public API | Tested, tried against local servers |
| Security: two-step sign-in, sign-in history, retention, export, closing an account | Tested, tried |
| Plans and billing | Tested against a stand-in written from Stripe's documents. Never run against Stripe |
| Admin console, public site, help | Tested, tried |
| Evaluations | Built, with live runs on invented emails (`packages/evals/README.md`) |
| Gmail through Composio, Google sign-in | Written from documents, never run live |
| Outlook, Microsoft sign-in, other languages, phone apps, production container image | Not built |

**Auto mode** (added after the third wave, off by default): emails of a rule the AI chose may go out without approval, for rules at the highest trust level, when the AI is at least 90% sure, the sender is verified and the text is the user's own, at most 20 in 24 hours. AI-written text and addresses only named inside an email still wait. Replaying the recorded answers of the real model on the 46 hostile emails of each rule suite at 90%: none caused a send. Below 90%, in the suite with several rules, 2 did.

**The assistant beside every screen** (Ctrl or Cmd + J). Built on CopilotKit, with our own look. It answers questions about the mailbox, prepares changes as cards, points at things on the screen, opens screens, and takes dictation where the browser offers it. Tested, tried.

- It has no tool that changes anything. It reads, or fills a card; the person's press on the card calls the same address the screens use, with the person's own rights. An emailed instruction can therefore at worst put a wrong card on the screen.
- Text from emails and web pages is fenced and marked as written by strangers. Addresses from an email that gives orders are refused, and so are addresses that are not in the mailbox and that the person did not type.
- Conversations live in the open browser tab. The server keeps counts for the daily limit and the cost, not what was said.
- This is the one place where the web app talks to a model (`apps/web/lib/companion/runtime.ts`): the answer streams to an open page, which a queue cannot do. `scripts/check-boundaries.mjs` refuses it anywhere else.
- Limits: the refusal of addresses covers the current answer, not ones earlier in the conversation. Small models sometimes pick a weaker tool than a person would.

**A web browser for the AI.** The assistant can offer to look something up on the web. After the person presses Start, the worker opens a browser on a machine made for that one task and throws it away afterwards: a Render sandbox, or a local Chromium in development. Each step shows its picture. Typing, and pressing anything that is not plainly harmless, asks first; passwords and card numbers are never typed; private network addresses are refused; the model that reads the pages sees the goal and the pages, nothing of the mailbox. The local browser is tested and tried. **The Render part is tested against a stand-in written from Render's SDK and has never run live**: that needs a Render key.

**Everyday use, from a walk through both apps** (2027-01-01). The study ran the other product and ours side by side on the same tasks and counted presses. We took over how it behaves, in our own words and design, and none of its code, text or look.

- The sidebar shows ten places and eight more under "Tools". Every other page is found with "Find any page" (Ctrl or Cmd + K) and on the "All pages" tab of Settings, and appears in the sidebar by itself when it is open or needs a look.
- The first screen is Today: what waits for a decision, new mail, what was done. Activity keeps its own address; old links still work.
- Setup fills the window and asks one thing per screen: four short scenes, the senders never read, what the person does, a list for each category (label, label and archive, nothing) with a small inbox that follows it, and drafts yes or no. Then the 50 newest emails, sorted in one press. Categories, roles and the order of their rules are in `packages/core/src/setup-categories.ts`; `setUpCategories` turns answers into rules and can be run again. It also makes three inbox tabs.
- Replies go from the list to the written answer in one press, with the email being answered shown above it.
- "New rule" starts with a sentence; the form is a tab. After accepting, "Try it on recent mail".
- Unsubscribing is one press or one key. The worker sends the sender's one-press request (RFC 8058) or writes to the address in their header; a sender with only a page is left for the person, whose own click opens it (`packages/core/src/unsubscribe-way.ts`, `apps/worker/src/features/unsubscribe.ts`).
- "Wrong choice?" on every email: pick the right rule or none. The worker takes back what was wrong and does what is right (`packages/db/src/corrections.ts`, `apps/worker/src/features/corrections.ts`).
- Cold email: the filter is placed above the first rule the AI decides, mail it is sure about stays out of Replies, and addresses of lead rules are never judged.
- The assistant can prepare a clean-up of a whole kind of mail. Its button opens the usual preview.

**Known gaps:** removing a mailbox does not unregister its Telegram webhook; pictures embedded inside an email show as placeholders; sending from another address works in the test mailbox only; two mailboxes are not checked against each other for bookings; calendar invitations are not emailed; an approver's role is not checked again when a delayed tool call runs; there is no way back in when both the phone and the recovery codes are lost; blocking a domain does not block its subdomains; meeting action items have no reminders and do not become tasks; a plan change that needs the bank's extra confirmation is refused; the app makes no refunds; tasks have no retention setting; people without rights still see some review buttons, which the server refuses.

**Next, in order:** one real Gmail account through Composio, end to end; Google sign-in; Stripe with a test key; a real calendar; then Outlook. Hosting and a container image come before anyone else uses it.

## The mail screen as a mail app

- One line per conversation across the whole window, under date headings. Opening one puts the list on the left and the email on the right; the folders sit in the app's own sidebar.
- Replies, forwards and drafts are written under the open conversation (`components/compose/InlineComposer.tsx`, started by `GET /api/mail/compose/start`). `/mail/compose` stays for new emails and old links.
- Leaving a conversation while writing saves the text to Drafts. Reply continues a draft that is already there.
- Sending asks first when the text still has a gap such as "[Your Name]", and AI drafts no longer end with one (`packages/core/src/leftovers.ts`).
