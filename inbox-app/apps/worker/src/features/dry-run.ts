import {
  decideAction, planMessage, TIER,
  type Lead, type Message, type PlannerDeps, type PolicyContext, type Rule, type SenderPattern,
} from "@app/core";
import {
  finishLabRun, getAccount, insertLabResult, LAB_JOB, listPatterns, listRulesForMatching, REPROCESSABLE, startLabRun,
  type Db, type Job, type LabAction, type LabCustomEmail, type LabMatch, type NewLabResult,
} from "@app/db";
import type { MailProvider } from "@app/mail";
import { enrichMessage, registerHandler, withDraftContext } from "../hooks";
import { accountEngine, type Engine } from "../pipeline";

/**
 * Dry run: plan and judge emails exactly as the pipeline does (planMessage,
 * then decideAction per action) and record what would happen. It never
 * executes anything: no mailbox write, and no row in decisions, actions_log
 * or leads_contacted. Results go to lab_results only.
 */

/** The only two provider calls a dry run can make. Both read. */
export type ReadOnlyMail = Pick<MailProvider, "getMessage" | "listRecentMessageIds">;

/** Narrow a provider so the write methods are not reachable at all. */
export function readOnly(provider: MailProvider): ReadOnlyMail {
  return {
    getMessage: (id) => provider.getMessage(id),
    listRecentMessageIds: (limit) => provider.listRecentMessageIds(limit),
  };
}

export type DryRunOutcome = Omit<NewLabResult, "hadDecision">;

/** Count model calls without changing what the planner sees. */
function counting(planner: PlannerDeps): { deps: PlannerDeps; calls: () => number } {
  let calls = 0;
  const wrap = <A extends unknown[], R>(fn: (...args: A) => Promise<R>) => (...args: A) => {
    calls++;
    return fn(...args);
  };
  return {
    deps: { ...(planner.modelOff ? { modelOff: true } : {}), classify: wrap(planner.classify.bind(planner)), extractLead: wrap(planner.extractLead.bind(planner)), draftReply: wrap(planner.draftReply.bind(planner)) },
    calls: () => calls,
  };
}

/** What the pipeline would do with one message, given these rules. Pure apart from the model calls in `planner`. */
export async function dryRunMessage(
  message: Message,
  rules: Rule[],
  patterns: SenderPattern[],
  planner: PlannerDeps,
  policyFor: (lead: Lead | undefined) => Promise<PolicyContext>,
): Promise<DryRunOutcome> {
  const base = {
    messageId: message.id, fromEmail: message.from.email, subject: message.subject, receivedAt: message.receivedAt, authPass: message.authPass,
    matched: false, ruleId: null, ruleName: null, source: null, confidence: null, matches: [] as LabMatch[], actions: [] as LabAction[], lead: null,
    model: null, tokensIn: 0, tokensOut: 0, modelCalls: 0, error: null,
  } satisfies Partial<DryRunOutcome>;

  if (message.isOutbound) return { ...base, reason: "Sent by the account owner" };

  const counted = counting(planner);
  const plan = await planMessage(message, rules, patterns, counted.deps);
  const usage = { model: plan.usage?.model ?? null, tokensIn: plan.usage?.tokensIn ?? 0, tokensOut: plan.usage?.tokensOut ?? 0, modelCalls: counted.calls() };
  if (!plan.matched) return { ...base, ...usage, reason: plan.reason };

  const ctx = await policyFor(plan.lead);
  const matches = plan.matches ?? [plan];
  const actions: LabAction[] = plan.actions.map((action) => {
    const { verdict, reason } = decideAction(action, plan, message, ctx);
    const { rule } = matches.find((match) => match.rule.id === action.ruleId) ?? plan;
    return {
      type: action.type, tier: TIER[action.type], params: action.params, generated: action.generated, verdict, reason, ruleId: rule.id, ruleName: rule.name,
      ...(action.delayMinutes ? { delayMinutes: action.delayMinutes, cancelIf: action.cancelIf ?? [] } : {}), ...(action.dropped ? { dropped: true } : {}),
    };
  });
  return {
    ...base, ...usage, matched: true, ruleId: plan.rule.id, ruleName: plan.rule.name, source: plan.source,
    reason: plan.reason, confidence: plan.confidence,
    matches: matches.map(({ rule, source, reason, confidence }) => ({ ruleId: rule.id, ruleName: rule.name, source, reason, confidence })), actions, lead: plan.lead ?? null,
  };
}

/** The rules a run uses: every rule as it is, or one rule alone, treated as on. */
export function rulesForRun(all: Rule[], scope: { ruleScope: string; ruleId: string | null }): Rule[] {
  if (scope.ruleScope !== "one") return all;
  const rule = all.find((candidate) => candidate.id === scope.ruleId);
  if (!rule) throw new Error("The rule was deleted before the run could start");
  return [{ ...rule, enabled: true }];
}

/**
 * Lead emails the run has "sent" so far. The real pipeline handles mail in
 * order and each lead email changes the next decision (duplicates, daily
 * cap), so a run over many emails has to carry that forward to agree with it.
 */
type LeadLedger = { sent: number; contacted: Set<string> };

function noteLeads(ledger: LeadLedger, actions: LabAction[]) {
  for (const action of actions) {
    if (action.type !== "send_lead_email" || action.verdict !== "apply" || !action.params.to) continue;
    ledger.sent++;
    ledger.contacted.add(action.params.to.toLowerCase());
  }
}

async function policyContext(engine: Engine, accountId: string, message: Message, lead: Lead | undefined, ledger: LeadLedger): Promise<PolicyContext> {
  const { db } = engine;
  const sentToday = Number((await db.query("select count(*)::int as n from leads_contacted where mail_account_id = $1 and contacted_at >= date_trunc('day', now())", [accountId]))[0].n);
  const email = lead?.email.toLowerCase();
  // A lead this same email already produced does not count as "contacted before".
  const before = email
    ? await db.query(
        `select 1 from leads_contacted lc where lc.mail_account_id = $1 and lc.email = $2 and not exists (
           select 1 from actions_log a join decisions d on d.id = a.decision_id where a.id = lc.action_id and d.message_id = $3)`,
        [accountId, email, message.id],
      )
    : [];
  return {
    confidenceThreshold: engine.confidenceThreshold,
    leadsSentToday: sentToday + ledger.sent,
    leadAlreadyContacted: before.length > 0 || (email ? ledger.contacted.has(email) : false),
  };
}

function customMessage(email: LabCustomEmail, owner: string): Message {
  return {
    id: "lab_custom", threadId: "lab_custom", from: { name: email.fromName || undefined, email: email.from.toLowerCase() }, to: [owner],
    subject: email.subject, bodyText: email.body ?? "", receivedAt: new Date(), isOutbound: false, authPass: email.authPass,
  };
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500);

type RunRow = { id: string; mail_account_id: string; kind: string; rule_scope: string; rule_id: string | null; message_limit: number | null; custom_email: LabCustomEmail | null; status: string };

/** The `lab-dry-run` job. Resumes where it stopped if the worker restarts; stops quietly if the run is deleted. */
export async function runDryRun(engine: Engine, runId: string, job?: Job): Promise<void> {
  const { db } = engine;
  const run = (await db.query<RunRow>("select * from lab_runs where id = $1", [runId]))[0];
  if (!run || run.status === "done" || run.status === "failed") return;

  try {
    const account = await getAccount(db, run.mail_account_id);
    if (!account) throw new Error("The mailbox no longer exists");
    const rules = rulesForRun(await listRulesForMatching(db, account.id), { ruleScope: run.rule_scope, ruleId: run.rule_id });
    const patterns = await listPatterns(db, account.id);
    const mail = readOnly(engine.providerFor(account));

    const custom = run.kind === "custom" ? customMessage(run.custom_email ?? { from: "unknown@invalid", subject: "", authPass: false }, account.email) : null;
    // Oldest first, the order the pipeline would have met them in.
    const ids = custom ? [custom.id] : (await mail.listRecentMessageIds(run.message_limit ?? 50)).reverse();
    await startLabRun(db, runId, ids.length);

    const ledger: LeadLedger = { sent: 0, contacted: new Set() };
    const recorded = new Map<number, LabAction[]>();
    for (const row of await db.query<{ position: number; actions: LabAction[] }>("select position, actions from lab_results where run_id = $1", [runId])) recorded.set(row.position, row.actions);

    for (const [position, id] of ids.entries()) {
      const earlier = recorded.get(position);
      if (earlier) {
        noteLeads(ledger, earlier);
        continue;
      }
      // Tell the queue this long job is alive, so it is not handed to a second worker.
      if (job) await db.query("update jobs set locked_at = now() where id = $1 and status = 'running'", [job.id]);

      let outcome: DryRunOutcome;
      let message: Message | null = custom;
      try {
        message ??= await mail.getMessage(id);
        const current = await enrichMessage({ engine, account, message });
        const forAccount = await accountEngine(engine, account.id);
        const scoped = { ...engine, confidenceThreshold: forAccount.confidenceThreshold };
        // The same extra draft guidance the pipeline would use, so a dry-run draft reads like the real one.
        const planner = forAccount.overBudget ? forAccount.planner : withDraftContext(forAccount.planner, { engine, account });
        outcome = await dryRunMessage(current, rules, patterns, planner, (lead) => policyContext(scoped, account.id, current, lead, ledger));
      } catch (error) {
        outcome = {
          messageId: id, fromEmail: message?.from.email ?? "unknown", subject: message?.subject ?? "(could not be read)", receivedAt: message?.receivedAt ?? null,
          authPass: message?.authPass ?? false, matched: false, ruleId: null, ruleName: null, source: null, reason: "This email could not be checked",
          confidence: null, matches: [], actions: [], lead: null, model: null, tokensIn: 0, tokensOut: 0, modelCalls: 0, error: errorText(error),
        };
      }
      noteLeads(ledger, outcome.actions);

      const hadDecision = custom ? false : await hasDecision(db, account.id, id);
      const alive = await insertLabResult(db, runId, position, { ...outcome, messageId: custom ? null : outcome.messageId, hadDecision });
      if (!alive) return;
    }
    await finishLabRun(db, runId);
  } catch (error) {
    await finishLabRun(db, runId, errorText(error));
  }
}

/** True when the email was really handled. One recorded as "no rule matched" or "skipped" with no actions can still be backfilled, so it does not count. */
async function hasDecision(db: Db, accountId: string, messageId: string): Promise<boolean> {
  return (await db.query(`select 1 from decisions d where d.mail_account_id = $1 and d.message_id = $2 and not (${REPROCESSABLE})`, [accountId, messageId])).length > 0;
}

registerHandler(LAB_JOB, (engine, job) => runDryRun(engine, String(job.payload.runId), job));
