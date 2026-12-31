# Rule engine contracts

Read with `WAVE2_CONTRACTS.md`. The engine is `packages/core/src/{match,planner,policy}.ts` (pure), `apps/worker/src/pipeline.ts` (plans one email, stores the decision) and `apps/worker/src/execute.ts` (runs, schedules and reverses actions).

## Matching

- Load rules for matching with `listRulesForMatching(db, accountId)`, never `listRules`: a rule in a rule set that is off (switched off, or outside its schedule) comes back as off. `listRules` is for showing and editing.
- Rules are walked by `position`. A matching rule ends the walk unless `rule.continueMatching` is true.
- `conditions.notFrom` / `notSubject` always win: over "any", over the AI, over learned patterns.
- Other conditions: `from`, `to`, `cc`, `subject`, `body`, `category` (the user's sender category, from `message.senderCategory`), `mailType` (`bulk` | `personal`, judged from headers).
- The shared model question is asked at most once per email. A rule the app manages may have its own check as well (`message.ruleChecks`, used by the cold-email filter), which can cost a second call.
- When a fixed match ended the walk, only undecided rules above it that have `continueMatching` are asked about.
- `plan.matches` lists every matching rule in order; `plan.rule` is the first.
- When the AI budget is used, `planner.modelOff` is true: fixed matches still run.

## Actions

- Actions of all matching rules are combined in rule order. A duplicate or contradiction stays in the plan with `dropped` and is stored as `skipped` with that reason. Only one of archive / move_folder / mark_spam, and one of draft_reply / reply, runs per email.
- Each action carries `ruleId`; `decideAction` uses **that** rule's trust level, source and confidence.
- `actions_log.rule_id` / `rule_name` say which rule asked. `decision_rules` stores the matches; **read the view `decision_matches`**, which also covers decisions written without rows there.

## Delayed actions

- `action.delayMinutes` (up to 90 days) and `action.cancelIf` (`replied`, `starred`, `read`).
- Status `scheduled` with `run_at`; `cancelled` when a condition came true or the user cancelled (`policy_reason` says which). An action that needs approval starts its delay when approved.
- Conditions are read from the mailbox just before running. If they cannot be read, the action fails; it never runs unchecked.
- Screens and routes use `changeScheduled` in `@app/db`: it checks ownership, reports per item and records the event. `cancelScheduledAction` and `rescheduleAction` are the raw steps underneath and check neither.
- An action that comes due while the mailbox is disconnected is looked at again every hour.
- An outbound action is claimed with one guarded update, so two jobs can never both send it.

## Adding an action type

`ActionType`, its tier (`TIER`) and its policy are in core. Implemented as features: `add_to_digest`, `set_category`, `notify` (tier 1). Declared but not implemented yet: `call_tool` (tier 2, always waits for approval).

1. In `apps/worker/src/features/<name>.ts` call `registerAction(type, { run, undo? })` from `../hooks`. `run` must be safe to repeat for one `actionId`. Return `inverse` for a mailbox change, or `undoData` when your `undo` reverses it; without either there is no Undo button.
2. Add one line to `apps/web/lib/rule-actions.ts` so rules may use it, and any parameter checks to `lib/rule-schema.ts`.
3. Add one line to `apps/web/components/rules/action-fields.ts`: its words and the control for its parameter. The rule builder, the assistant's editor, the summaries and the trust explanation are drawn from it; without a line the action still works, under its plain name. A list of choices comes from an API path answering `{ choices: [{ value, label }] }` (for example `/api/rules/choices/categories`). The file is merged by union, so add whole lines.
4. Labels are in `apps/web/lib/labels.ts`.

## Changing rules

- Every insert, update and delete on `rules` is recorded in `rule_versions` by a trigger, in the same transaction. Nothing has to be called.
- To say who made the change, write through `asRuleActor(db, { kind: "person" | "assistant" | "api", label })`, which returns a `Db`. In a web route use `rulesDb()` from `app/api/rules/shared.ts`. To say why, call `noteRuleReason(tx, "…")` in the transaction (used when a category is renamed or merged).
- Saving a digest records which rules it started or stopped listing.
- `managedRule(accountId, ruleId)` names the rules the app keeps itself (blocked senders, the cold-email filter) and their own screen. The rule builder refuses to save over them. A new rule of this kind needs an entry there.

## Adding what the app knows about a message

`registerMessageEnricher(name, fn)` in `../hooks` runs before matching, in the pipeline and in dry runs. It may set `senderCategory` and `ruleChecks`; a check also runs in dry runs, so it must only read. A throwing enricher makes the job retry.

## Code that changes a mailbox

The app learns from what the user does in their own mail program (`/learning`), so it must recognise its own changes. Any new worker code that changes mail has to write its record **before** the change and be known to `packages/db/src/learning-match.ts`. `apps/worker/test/learning-sources.test.ts` fails for a source it does not know. Prefer `requestMailboxOps` or a rule action: both are already covered.

## Attachments

`Message.attachments` holds id, name, type and size, never content. `hasAttachment(message, wanted)` in core returns `null` when the provider did not report attachments; never read that as "none".
