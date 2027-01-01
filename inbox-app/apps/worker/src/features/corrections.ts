import { planMessage, TIER, type Plan, type Rule } from "@app/core";
import { CORRECT_JOB, getAccount, listRulesForMatching, refreshDecisionStatus } from "@app/db";
import { enrichMessage, registerHandler, withDraftContext } from "../hooks";
import { executeAction, isFinalAttempt, undoAction, type ActionRow } from "../execute";
import { withContext, withFieldSupport } from "../message-context";
import { accountEngine, decideActions, insertActions, insertMatches } from "../pipeline";

const CHOSEN = "You chose this rule";

/** The rule as if the email fitted it: a person said so. Its actions are untouched. */
const asChosen = (rule: Rule): Rule => ({ ...rule, enabled: true, conditions: {}, threadScope: "every", continueMatching: false });

/**
 * Put one email right after a person said the app chose wrong (see
 * correctDecision): take back what the wrong rules did, then do what the
 * chosen rule asks. An email is still never sent without being looked at:
 * anything outbound waits in the review queue. Safe to retry: what was taken
 * back or written is not repeated.
 */
registerHandler(CORRECT_JOB, async (engine, job) => {
  const { db } = engine;
  const { accountId, decisionId, ruleId } = job.payload as { accountId: string; decisionId: string; ruleId: string | null };
  const account = await getAccount(db, accountId);
  if (!account || account.status !== "active") return;
  const [decision] = await db.query<{ message_id: string }>("select message_id from decisions where id = $1 and mail_account_id = $2", [decisionId, accountId]);
  if (!decision) return;

  const wrong = await db.query<{ id: string }>(
    "select id from actions_log where decision_id = $1 and ($2::text is null or rule_id is distinct from $2) and status = 'applied' and inverse is not null and undone_at is null order by position desc",
    [decisionId, ruleId],
  );
  for (const action of wrong) await undoAction(engine, { actionId: action.id });

  if (!ruleId) {
    await db.tx(async (tx) => {
      await tx.query("delete from decision_rules where decision_id = $1", [decisionId]);
      await tx.query("update decisions set rule_id = null, rule_name = null, source = null, confidence = null, reason = 'You said no rule fits this email' where id = $1", [decisionId]);
    });
    return;
  }

  const provider = engine.providerFor(account);
  const has = await db.query("select 1 from decision_rules where decision_id = $1 and rule_id = $2", [decisionId, ruleId]);
  if (has.length > 0) {
    // It had matched beside the wrong ones, or this is a retry: only the others go.
    await db.query("delete from decision_rules where decision_id = $1 and rule_id is distinct from $2", [decisionId, ruleId]);
    await db.query("update decisions d set rule_id = m.rule_id, rule_name = m.rule_name, source = m.source, confidence = m.confidence, reason = m.reason from decision_rules m where d.id = $1 and m.decision_id = d.id", [decisionId]);
  } else {
    const rule = (await listRulesForMatching(db, accountId)).find((entry) => entry.id === ruleId);
    if (!rule) return;
    const retry = !isFinalAttempt(job);
    const message = await withContext({ db, account, mail: provider, retry, message: await enrichMessage({ engine, account, message: await provider.getMessage(decision.message_id) }) });
    const forAccount = await accountEngine(engine, accountId);
    const planner = forAccount.overBudget ? forAccount.planner : withDraftContext(withFieldSupport(forAccount.planner, { db, account, mail: provider, retry }), { engine, account });
    const chosen = asChosen(rule);
    const planned = await planMessage(message, [chosen], [{ ruleId, field: "from", value: message.from.email.toLowerCase(), exclude: false }], planner);
    if (!planned.matched) return;
    const match = { rule, source: "user" as const, reason: CHOSEN, confidence: 1 };
    const plan: Extract<Plan, { matched: true }> = { ...planned, ...match, matches: [match] };
    const actions = (await decideActions(db, accountId, message, plan, forAccount)).map((action) =>
      TIER[action.type] >= 2 && action.verdict === "apply" ? { ...action, verdict: "ask", reason: `${CHOSEN} afterwards, so look at it before it is sent`, autoCap: undefined } : action);
    await db.tx(async (tx) => {
      await tx.query("select id from decisions where id = $1 for update", [decisionId]);
      await tx.query("delete from decision_rules where decision_id = $1", [decisionId]);
      await insertMatches(tx, decisionId, [match]);
      await tx.query(
        "update decisions set rule_id = $2, rule_name = $3, source = 'user', confidence = 1, reason = $4, tokens_in = tokens_in + $5, tokens_out = tokens_out + $6, model = coalesce($7, model) where id = $1",
        [decisionId, rule.id, rule.name, CHOSEN, plan.usage?.tokensIn ?? 0, plan.usage?.tokensOut ?? 0, plan.usage?.model ?? null],
      );
      const [{ next }] = await tx.query<{ next: number }>("select coalesce(max(position) + 1, 0)::int as next from actions_log where decision_id = $1", [decisionId]) as [{ next: number }];
      await insertActions(tx, accountId, message, decisionId, actions, next);
    });
  }

  const waiting = await db.query<ActionRow>("select * from actions_log where decision_id = $1 and status in ('pending', 'executing') order by position", [decisionId]);
  try {
    for (const action of waiting) await executeAction(engine, provider, account, decision.message_id, action, isFinalAttempt(job));
  } finally {
    await refreshDecisionStatus(db, decisionId);
  }
});
