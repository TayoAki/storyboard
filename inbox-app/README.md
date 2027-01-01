# Inbox app

Email rules you can trust and undo. Rules act on a mailbox; nothing is lost, nothing irreversible happens without a human, and every reversible action can be undone.

**Editing the code? Start with the [cheat sheet](docs/CHEATSHEET.md): what to change, and in which file.**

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

Open http://localhost:3000. You land on the sign-in screen: under **Development sign-in**, keep the suggested address (`you@yourcompany.test`, or `SEED_EMAIL` if you set it) and press **Sign in**. Then go to **Sandbox inbox** and deliver a test email. The seed creates a sandbox mailbox and three rules: Receipts, Website leads and Newsletters.

## Sign-in and mailboxes

- **Development sign-in** asks for an email address and nothing else. It exists only when `NODE_ENV` is not `production`, or when the server is started with `ALLOW_DEV_LOGIN=1`. Never set that on a server other people can reach: anyone could sign in as anyone.
- **Google sign-in** appears when `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `AUTH_SECRET` (32 characters or more, for example from `openssl rand -base64 32`) are set, plus `APP_URL` in production. Register `<APP_URL>/api/auth/google/callback` as the redirect address. It asks for name and address only, never for mail. It has been tested with stubbed answers, **not against Google itself**.
- Production needs HTTPS: the session cookie is only sent over a secure connection. The database keeps a hash of each session token, never the token. A sign-in lasts 30 days after it was last used, and at most 90 days.
- One person can have several mailboxes. Switch with the menu at the bottom of the sidebar; add, rename, remove or choose the default on **Mailboxes** (`/accounts`). **Signed-in devices** (`/accounts/sessions`) lists where you are signed in and can sign any of them out.
- **Connect Gmail** on that screen appears when `COMPOSIO_API_KEY` is set (and, in production, `APP_URL`).
- `apps/web/proxy.ts` guards every page and API route. The exceptions are listed in `apps/web/lib/auth/policy.ts`: `/api/health`, `/api/v1` (API keys) and provider webhooks that check their own signature.

To call a signed-in route from a script, sign in first and say which site you come from:

```bash
curl -c jar.txt -H 'Origin: http://localhost:3000' -H 'Content-Type: application/json' -d '{"email":"you@yourcompany.test"}' http://localhost:3000/api/auth/dev
```

```bash
curl -b jar.txt http://localhost:3000/api/rules
```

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

Google sign-in, connecting Gmail and the Composio adapter are written from public documentation and have not been run against Google or a live Composio project.
