# Inbox app

Email rules you can trust and undo. Rules act on a mailbox; nothing is lost, nothing irreversible happens without a human, and every reversible action can be undone.

The full plan, including what is and is not built, is in [`docs/BUILD_PLAN.md`](docs/BUILD_PLAN.md) (see section 18 for status).

## Run it locally

Needs Node 22+, pnpm and PostgreSQL 16 (`docker compose up -d db` starts one).

```bash
pnpm install
```

```bash
cp .env.example .env
```

Set `LLM_API_KEY` in `.env` (any OpenAI-compatible endpoint; OpenRouter by default), then:

```bash
set -a && . ./.env && set +a && pnpm seed
```

Start the worker and the web app in two terminals (load `.env` in each the same way):

```bash
pnpm dev:worker
```

```bash
pnpm dev:web
```

Open http://localhost:3000, go to **Sandbox inbox**, and deliver a test email. The seed creates a sandbox mailbox and three rules: Receipts, Website leads and Newsletters.

## Checks

```bash
pnpm check
```

Runs the module-boundary check, the typecheck and the tests. The integration tests need a database named `inbox_test` (override with `TEST_DATABASE_URL`); they drop and recreate its schema.

## Layout

| Path | What it is |
|---|---|
| `packages/core` | Matching, planner, policy and the lead rule. Pure: no network, no database |
| `packages/mail` | `MailProvider` interface, sandbox mailbox, Composio Gmail adapter |
| `packages/db` | Migrations, query layer, job queue, commands (ingest, approve, reject, undo) |
| `packages/ai` | Model calls: classify, lead extraction, draft |
| `apps/worker` | Processes jobs. The only code that changes a mailbox |
| `apps/web` | Next.js UI and API |

## Not ready for real users

There is no sign-in yet: the app runs as one seeded account and refuses to serve in production unless `ALLOW_NO_AUTH=1`. The Composio adapter is written from their docs and has not been run against a live project.
