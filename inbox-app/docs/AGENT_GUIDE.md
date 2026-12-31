# Guide for contributors working in parallel

Read `docs/BUILD_PLAN.md` (sections 3, 5.2, 8 and 18) and `README.md` first.

## Ground rules

- **Original work only.** Do not open, read or copy any other project's source (including any Inbox Zero checkout on this machine), its copy, or its design. Build from the plan and this codebase.
- **Real features, no filler.** Every screen must work against real data through real API routes. Never add files to raise a count.
- **Safety model is not negotiable.** Only `apps/worker` changes a mailbox. The web app enqueues jobs. Outbound mail never runs on a model's say-so. Do not weaken `packages/core/src/policy.ts`.
- **No sign-in yet.** Use `requireAccount()` / `currentAccount()` from `apps/web/lib/account.ts` and call `devAccessDenied()` at the top of every API route, as the existing routes do.

## Staying out of each other's way

You own only the paths named in your brief. Do not edit other files, with these exceptions, where you may **append whole lines only**:

| File | What to append |
|---|---|
| `apps/web/lib/nav.ts` | one `{ href, label, group?, icon? }` line for a top-level screen (icon names: see `ICON_NAMES` in the UI kit) |
| `packages/*/src/index.ts` | one `export * from "./your-file";` line |
| `apps/worker/src/features/index.ts` | one `import "./your-feature";` line (above `export {};`) |

- **Migrations:** add a new file `packages/db/migrations/<NNN>_<name>.sql` using the number range in your brief. Never edit an existing migration.
- **Worker behaviour:** do not edit `apps/worker/src/pipeline.ts`. Put your code in `apps/worker/src/features/<name>.ts` and use `onMessage(...)` and `registerHandler(...)` from `apps/worker/src/hooks.ts`.
- **Dependencies:** do not add npm packages. If you believe one is essential, say so in your report instead.
- If you need a change in a file you do not own, describe it in your report; do not make it.

## Environment

- PostgreSQL 16 runs locally. If a connection is refused, run `pg_ctlcluster 16 main start`.
- Use your own databases so parallel runs do not collide (the `inbox` role can create databases):
  - dev: `createdb -h localhost -U inbox inbox_<yourname>` (password `inbox`), then `DATABASE_URL=postgres://inbox:inbox@localhost:5432/inbox_<yourname> pnpm seed`
  - tests: `TEST_DATABASE_URL=postgres://inbox:inbox@localhost:5432/inbox_test_<yourname>` (create it the same way)
- Run `pnpm install` once in your checkout.
- Web dev server: `cd apps/web && NEXT_DIST_DIR=.next-<yourname> pnpm next dev --port <your port>`. Stop only the processes you started.
- Model calls (only if your brief needs them): `LLM_API_KEY=sk-or-v1-dummy NODE_USE_ENV_PROXY=1`, default model `openai/gpt-4o-mini` via OpenRouter. Keep calls few.
- The scratchpad folder is shared: keep your scripts, logs and screenshots in your own subfolder named after you, and stop only processes whose working directory is your checkout.
- A browser is available: `require('playwright')` works with `chromium.launch()`. Do not install Playwright.

## Conventions

- TypeScript strict. Zod for every API input. Plain SQL through `getDb()`; no ORM.
- Server components read the database directly; client components call API routes and then `router.refresh()`.
- Use the shared UI kit in `apps/web/components/ui/` (see its `README.md`). Do not write one-off buttons, dialogs or tables; if the kit lacks something general, report it.
- Write for the user in plain language: short labels, no jargon.
- Files stay under 400 lines. Co-locate a feature's components in `apps/web/components/<feature>/`.
- Tests: unit tests next to the package (`packages/*/test`), integration tests in `apps/worker/test/<feature>.test.ts` using `apps/worker/test/harness.ts`.

## Before you finish

1. `pnpm check:boundaries` passes.
2. `pnpm typecheck` passes (it covers the web app too), and `cd apps/web && NEXT_DIST_DIR=.next-<yourname> pnpm next build` succeeds.
3. Your tests pass with your `TEST_DATABASE_URL`, and the existing tests still pass.
4. You opened your screens in a browser at desktop and phone width, clicked through the main flow, and saw no console errors.
5. Commit your work on your branch with a clear message. Do not push.

## Report back

State plainly: what you built (screens, routes, components, tables), what you verified and how, what is unfinished or stubbed, and any change you need in files you do not own.
