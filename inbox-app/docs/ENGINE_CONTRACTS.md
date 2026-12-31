# Rule engine contracts

Read with `WAVE2_CONTRACTS.md`. The engine is `packages/core/src/{match,planner,policy}.ts` (pure), `apps/worker/src/pipeline.ts` (plans one email, stores the decision) and `apps/worker/src/execute.ts` (runs, schedules and reverses actions).

## Matching

- Rules are walked by `position`. A matching rule ends the walk unless `rule.continueMatching` is true.
- `conditions.notFrom` / `notSubject` always win: over "any", over the AI, over learned patterns.
- Other conditions: `from`, `to`, `cc`, `subject`, `body`, `category` (the user's sender category, from `message.senderCategory`), `mailType` (`bulk` | `personal`, judged from headers).
- The model is asked at most once per email. When a fixed match ended the walk, only undecided rules above it that have `continueMatching` are asked about.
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
- Commands in `@app/db`: `cancelScheduledAction(db, actionId)`, `rescheduleAction(db, actionId, runAt)` (a past time runs it now). Neither checks ownership: the caller must.

## Adding an action type

`ActionType`, its tier (`TIER`) and its policy are in core. Declared but not implemented yet: `add_to_digest`, `set_category`, `notify` (tier 1), `call_tool` (tier 2, always waits for approval).

1. In `apps/worker/src/features/<name>.ts` call `registerAction(type, { run, undo? })` from `../hooks`. `run` must be safe to repeat for one `actionId`. Return `inverse` for a mailbox change, or `undoData` when your `undo` reverses it; without either there is no Undo button.
2. Add one line to `apps/web/lib/rule-actions.ts` so rules may use it, and any parameter checks to `lib/rule-schema.ts`.
3. Labels are in `apps/web/lib/labels.ts`.

## Adding what the app knows about a message

`registerMessageEnricher(name, fn)` in `../hooks` runs before matching, in the pipeline and in dry runs. Today it may set `senderCategory`. A throwing enricher makes the job retry.
