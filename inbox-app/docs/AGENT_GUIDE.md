# Guide for contributors working in parallel

For wave three, your area and brief are in `docs/WAVE3.md`.

Read `docs/BUILD_PLAN.md` (sections 3, 5.2, 8 and 18), `README.md` and `docs/WAVE2_CONTRACTS.md` (mail provider methods, user-initiated mailbox jobs, draft context, reprocessing) and `docs/ENGINE_CONTRACTS.md` (several rules per email, delayed actions, adding an action type) first.

## Ground rules

- **Original work only.** Do not open, read or copy any other project's source (including any Inbox Zero checkout on this machine), its copy, or its design. Build from the plan and this codebase.
- **Real features, no filler.** Every screen must work against real data through real API routes. Never add files to raise a count.
- **Safety model is not negotiable.** Only `apps/worker` changes a mailbox. The web app enqueues jobs. Outbound mail never runs on a model's say-so. Do not weaken `packages/core/src/policy.ts`.
- **Everything needs sign-in.** `apps/web/proxy.ts` refuses signed-out and cross-site requests before a route runs. Still call `devAccessDenied()` (it means "not signed in") at the top of every API route and use `requireAccount()` / `currentAccount()` from `apps/web/lib/account.ts`: they return the mailbox the signed-in person has selected. Filter every query by that account's id; another person's id must look exactly like one that does not exist.
- **A webhook** that a provider calls has no session. Add its path to `SIGNED_WEBHOOKS` in `apps/web/lib/auth/policy.ts` and check the provider's signature or secret in the route with a `verify…()` function or `timingSafeEqual`; `apps/web/test/auth-proxy.test.ts` fails otherwise. Never use the browser session in such a route: it has no cross-site protection.

## Staying out of each other's way

You own only the paths named in your brief. Do not edit other files, with these exceptions, where you may **append whole lines only**:

| File | What to append |
|---|---|
| `apps/web/lib/nav.ts` | one `{ href, label, group?, icon?, badge?, only? }` line in `NAV` for a top-level screen; and, only if it needs a new sidebar heading, one line in `NAV_GROUPS` |
| `apps/web/lib/nav-badges.ts` | one line in `COUNTERS` for a sidebar count (see "Adding a screen") |
| `packages/*/src/index.ts` | one `export * from "./your-file";` line |
| `apps/web/lib/rule-actions.ts` | one action line, once the worker can run it |
| `apps/worker/src/features/index.ts` | one `import "./your-feature";` line (above `export {};`) |

- **Migrations:** add a new file `packages/db/migrations/<NNN>_<name>.sql` using the number range in your brief. Never edit an existing migration.
- **Worker behaviour:** do not edit `apps/worker/src/pipeline.ts`. Put your code in `apps/worker/src/features/<name>.ts` and use `onMessage(...)` and `registerHandler(...)` from `apps/worker/src/hooks.ts`.
- **Dependencies:** do not add npm packages. If you believe one is essential, say so in your report instead.
- If you need a change in a file you do not own, describe it in your report; do not make it.

## Adding a screen

1. Create `apps/web/app/<name>/page.tsx` (a server component that starts with a `PageHeader`). Loading, error and not-found states are already covered by `app/loading.tsx`, `app/error.tsx` and `app/not-found.tsx`.
2. Append one line to `NAV` in `apps/web/lib/nav.ts`, for example `{ href: "/cleanup", label: "Clean up", group: "Mail", icon: "archive", sub: true },`. Keep `sub: true` unless the screen belongs among the eight under "Tools": without it the sidebar grows.
   - `group` must be one of `NAV_GROUPS` in the same file (Mail, Automation, Reports, Account, Developer); leave it out for the few everyday screens at the top. `icon` must be a name from the kit's `ICON_NAMES`. Both are type-checked, so a typo fails `pnpm typecheck`.
   - Sub-pages (`/cleanup/123`) need no line: the parent stays highlighted.
3. **A count beside the screen** (things waiting for the user): append one line to `COUNTERS` in `apps/web/lib/nav-badges.ts` with a key, the words read after the number, a tone, and a query that returns one integer column `n` for the account in `$1`; then add `badge: "<key>"` to your `NAV` line. The count then shows in the sidebar, the phone menu and the command palette, and refreshes on its own. A counter that throws is left out and logged; it cannot break a page, but add a test for your query (see `apps/web/test/routes-account.test.ts`, "nav badges").
4. **A screen not everyone should see:** `only: "dev"` hides the link in production unless `ENABLE_KIT=1`; `only: "sandbox"` hides it unless the account is a sandbox account. The link is only hidden: make the page refuse too (`if (!devPagesEnabled()) notFound();`, as `app/kit/page.tsx` does).
5. **Something in the frame around every screen** (such as a button in the top bar): `AppShell` has two slots, `accountMenu` and `topbarActions`, filled in `apps/web/app/layout.tsx`. Build the component in your own folder and report the one-line change the layout needs; do not edit the shell.

Details and examples: `apps/web/components/ui/README.md`, section "Shell".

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
- Use the shared UI kit in `apps/web/components/ui/` (see its `README.md`, and every component live at `/kit`). Do not write one-off buttons, dialogs or tables; if the kit lacks something general, report it. The kit now also has: a long list that stays smooth at thousands of rows (`VirtualList`), resizable panes (`SplitPanes`, inside `WidePage`), an email body field and recipient chips (`ComposeField`, `RecipientInput`), `Combobox`, `MultiSelect`, `DateRangePicker`, `DateTimePicker`, `SegmentedControl`, `Stepper`, `SplitButton`, `InlineEdit`, `Banner`, `DiffView`, `CodeView`, `DownloadButton` and `ShortcutHint`.
- Write for the user in plain language: short labels, no jargon.
- Files stay under 400 lines. Co-locate a feature's components in `apps/web/components/<feature>/`.
- Tests: unit tests next to the package (`packages/*/test`), integration tests in `apps/worker/test/<feature>.test.ts` using `apps/worker/test/harness.ts`.
- Web tests live in `apps/web/test/` and may import the web app with `@/…`. Test an API route by calling its handler directly: `import { POST } from "@/app/api/things/route"; const result = await call(POST, { body, params: { id } });` with `call`, `setupDb`, `reset`, `addRule` and `addAction` from `apps/web/test/helpers.ts` (two people with one mailbox each are created and signed in; `call(POST, { as: "other" })` calls as the second one, `as: "nobody"` signed out). For a route that takes an id, add a line to `ATTEMPTS` in `apps/web/test/auth-isolation-routes.test.ts`. For each route cover a refused body, another account's id, and the working case. Web tests must not import the worker.

## Roles

People can share a mailbox as owner, admin, member or viewer. `requireAccount()` and the proxy check the role for you, but:

- Add one line to `ROUTES` in `apps/web/lib/auth/access.ts` for each new route that changes something. `access-routes.test.ts` prints the line. Anything that sends, or sets up something that sends by itself, is `send`.
- Use `requireMember()` when a route needs to know the person, and queue work through the existing `request…` commands so the worker checks the role again.
- A route that changes rules, or when they run, is wrapped in `ruleChange()` (`apps/web/lib/rule-refusal.ts`) and writes through `rulesDb()`; anything that affects a rule from the side calls `assertMayChangeRules()`.
- `bulkDecide` can answer `needs_second` or `not_allowed`, and `approveAction` can throw `ApprovalHeld`.
- `auth-isolation-routes.test.ts` is full: put your attempts in a file of your own, as `team-attempts.ts` does, and add it to `area-attempts.ts`.

## Keeping the machine usable

Several engineers share four cores and 15 GB of memory.

- `pnpm check:fast` runs every check of `pnpm check` side by side. Create your four databases first (`inbox_test_<yourname>_s1` to `_s4`, each with `synchronous_commit = off`) and set `TEST_DATABASE_BASE=postgres://inbox:inbox@localhost:5432/inbox_test_<yourname>_s`.
- While working, run only the test files you are changing; run everything before you commit.
- Stop your web server and worker whenever you are not using them, and always before you finish.
- Keep any one command, and any measuring or browser script, to about a minute.

## Before you finish

1. `pnpm check:boundaries` passes.
2. `pnpm typecheck` passes (it covers the web app too), and `cd apps/web && NEXT_DIST_DIR=.next-<yourname> pnpm next build` succeeds.
3. Your tests pass with your `TEST_DATABASE_URL`, and the existing tests still pass.
4. You opened your screens in a browser at desktop and phone width, in light and dark, clicked through the main flow, and saw no console errors and no sideways page scroll.
5. Commit your work on your branch with a clear message. Do not push.

## Report back

State plainly: what you built (screens, routes, components, tables), what you verified and how, what is unfinished or stubbed, and any change you need in files you do not own.

## Animated scenes

The scenes in the setup and the film on the home page are Remotion components in `apps/web/components/film/`. They play live in the page (`ScenePlayer`), use the theme's colours, and stand still for anyone who asked for less movement. Every position comes from the frame number: no CSS transitions or timers inside a scene. `pnpm --filter @app/web film` renders the film to `apps/web/out/film.mp4`; it downloads the renderer when run, so the app itself ships only the player.
