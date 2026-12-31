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
- `conditions.calendar` (`invite`, `update`, `cancellation`, `reply`, `any`) reads technical marks only: `message.headers.calendar`, or calendar data in the text (`packages/core/src/calendar.ts`). A provider that passes the `Content-Type` of every part to `parseMessageHeaders` makes every invitation recognisable; without that, only those marked on the email itself or carrying their data in the text are.

## Conversations

- `rule.threadScope`: `every`, `first`, or `until_replied` (until the user has written in it). `rule.keepConversation`: a rule only the AI could settle stays matched without a question when it handled the email before, the subject is the same, the rule was not edited since, and nobody undid, rejected or cancelled what it did there. `rule.answerEveryTime: false`: one reply or draft per conversation.
- A rule object without these fields works as before they existed (every email on its own). `NEW_RULE_CONVERSATION` is what a new rule gets, in `lib/rule-schema.ts`; lead rules always use `EACH_ON_ITS_OWN`.
- `message.conversation` answers from the app's records first (`conversationRecords`) and reads the thread only when they leave the question open. When it cannot be read, the job retries; on the last try, and in dry runs, the rule is left out and `plan.heldBack` says so (`decisions.held_back`).
- A continued match has source `thread` and an `origin` (`static`, `pattern`, `model`). Use `originOf(match)`: a missing origin counts as the AI's. Policy asks about every outbound action on a continued match.
- Mail a rule sent by itself, a forward and an automatic reply do not count as the user writing (`sentByRules`, `decisions.auto_sent`).

## Fields the AI fills in

- `FILLABLE` in `packages/core/src/fill.ts` is the whole list: label, folder, category, forward note, draft guidance. `lib/rule-schema.ts` refuses a `{{…}}` part anywhere else, the planner drops it, and policy refuses it a third time.
- All fields of all matching rules cost one call: with the classification when there is one (up to 8 fields), else `planner.fillFields`.
- Every value passes `checkValue`. `action.allowed` limits it to a list. A value that cannot be used drops that action only. New label and folder names are counted in `ai_new_names`, at most `NEW_NAMES_PER_DAY`.
- `action.filled` (`actions_log.filled`) keeps the template, what the AI wrote and why a value was refused. A filled action is `generated`, so an outbound one always waits. `bulkDecide` takes `edited.value`, held to the same limits (`checkEdit`).
- A category the AI filled in (`message.senderCategoryFilled`) never unlocks automatic sending.

## Actions

- A lead rule that a trusted form tool triggered without giving an address still runs its other actions. An AI-matched lead rule may take the sender as the lead (`isUsableLead`); that email always waits.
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

`ActionType`, its tier (`TIER`) and its policy are in core. Implemented as features: `add_to_digest`, `set_category`, `notify`, `create_task` (tier 1), `attach_files`, and `call_tool` (tier 2, always waits, and can only be approved on `/tools/approvals`, which shows the exact request).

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

`Message.attachments` holds id, name, type and size, never content. `hasAttachment(message, wanted)` in core returns `null` when the provider did not report attachments; never read that as "none". Rules use it through `conditions.attachment` ("any", kinds, extensions); mail nobody reported on does not match.

A rule attaches files with the action `attach_files` (`params.files`, library ids). It is part of the rule's own draft, never a step of its own, and the planner puts it on the draft's action. Triggers in `212_rule_attach_files.sql` keep it equal to `rule_files`, whichever is changed, and leave out any file that is not in the mailbox's own library.
