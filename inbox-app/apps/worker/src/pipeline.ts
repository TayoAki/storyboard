import { randomUUID } from "node:crypto";
import { ALREADY_ANSWERED, decideAction, isAutoReply, NEW_NAMES_PER_DAY, originOf, planMessage, TIER, type CancelCondition, type FilledField, type HeldBack, type Message, type Plan, type PlannedAction, type PlannerDeps, type PolicyContext, type RuleMatch } from "@app/core";
import {
  autoModeSends, type EngineSettings,
  claimNewName, createSandboxStore, enqueueScheduled, getAccount, listPatterns, listRulesForMatching, loadEngineSettings, notingMailState, refreshDecisionStatus, REPROCESSABLE, ruleAnsweredThread, SENT_BY_OWNER,
  type AppsClient, type Db, type Handlers, type Job, type MailAccount, type Queryable,
} from "@app/db";
import { ComposioGmailProvider, SandboxMailProvider, type MailProvider } from "@app/mail";
import "./features";
import { executeAction, executeApproved, isFinalAttempt, runScheduledAction, undoAction, type ActionRow } from "./execute";
import { enrichMessage, featureHandlers, runMessageHooks, withDraftContext } from "./hooks";
import { withContext, withFieldSupport } from "./message-context";

export type ModelChoice = { classifyModel: string; draftModel: string };

export type Engine = {
  db: Db;
  /** Model steps using the deployment's models. */
  planner: PlannerDeps;
  /** Model steps for an account that chose its own models. Falls back to `planner` when absent. */
  plannerFor?: (models: ModelChoice) => PlannerDeps;
  /** The deployment's model names, used when an account has not chosen its own. */
  deploymentModels?: ModelChoice;
  /** Deployment default; an account's saved setting takes precedence. */
  confidenceThreshold: number;
  providerFor(account: MailAccount): MailProvider;
  /** Apps through Composio. Left out: as this server's settings say. */
  apps?: AppsClient | null;
};

/** Thrown in place of a model call once an account has used its daily token budget. */
export class BudgetReached extends Error {
  constructor(readonly why: string) {
    super(why);
  }
}

/**
 * What to use for one account: its saved confidence threshold and models, and
 * model steps that refuse to run once its daily token budget is spent.
 */
export async function accountEngine(engine: Engine, accountId: string): Promise<{ planner: PlannerDeps; confidenceThreshold: number; auto: EngineSettings["auto"]; overBudget: boolean; overBudgetWhy: string | null }> {
  const deployment = engine.deploymentModels ?? { classifyModel: "", draftModel: "" };
  const settings = await loadEngineSettings(engine.db, accountId, deployment);
  const custom = settings.classifyModel !== deployment.classifyModel || settings.draftModel !== deployment.draftModel;
  let planner = custom && engine.plannerFor ? engine.plannerFor({ classifyModel: settings.classifyModel, draftModel: settings.draftModel }) : engine.planner;
  if (settings.overBudget) {
    const stop = async (): Promise<never> => {
      throw new BudgetReached(settings.overBudgetWhy!);
    };
    planner = { modelOff: settings.overBudgetWhy!, classify: stop, extractLead: stop, draftReply: stop };
  }
  return { planner, confidenceThreshold: settings.confidenceThreshold, auto: settings.auto, overBudget: settings.overBudget, overBudgetWhy: settings.overBudgetWhy };
}

export function defaultProviderFor(db: Db, env: Record<string, string | undefined> = process.env) {
  return (account: MailAccount): MailProvider => notingMailState(mailboxOf(account), db, account.id);

  function mailboxOf(account: MailAccount): MailProvider {
    if (account.provider === "sandbox") return new SandboxMailProvider(createSandboxStore(db, account.id), account.email);
    if (account.provider === "composio") {
      if (!env.COMPOSIO_API_KEY || !account.external_id) throw new Error("Composio is not configured for this account");
      return new ComposioGmailProvider({ apiKey: env.COMPOSIO_API_KEY, userId: account.user_id, connectedAccountId: account.external_id, ownerEmail: account.email });
    }
    throw new Error(`Unknown mail provider: ${account.provider}`);
  }
}

export type ProcessMessagePayload = {
  accountId: string;
  messageId: string;
  /**
   * Process the message again even though it has a decision. Honoured only
   * while that decision is "no rule matched" or "skipped" with no actions;
   * otherwise the job behaves like a normal retry. Queue it with
   * `requestReprocess` so each request has its own idempotency key.
   */
  reprocess?: boolean;
};

type DecisionValues = {
  ruleId: string | null; ruleName: string | null; source: string | null; reason: string; confidence: number | null;
  model: string | null; tokensIn: number; tokensOut: number; status: string; heldBack?: HeldBack[];
};
export type NewAction = {
  type: keyof typeof TIER; params: Record<string, string>; verdict: string; reason: string;
  ruleId: string; ruleName: string; delayMinutes: number; cancelIf: CancelCondition[];
  filled?: FilledField[];
  /** Allowed only by auto mode, which sends at most this many in 24 hours. */
  autoCap?: number;
  /** A reply or draft of a rule that answers a conversation only once. */
  onceOnly: boolean;
};

/**
 * Two limits that emails handled side by side could each believe they are
 * within: one answer per conversation, and new names per day. Looked at again
 * under a lock, in the transaction that records the action.
 */
async function overLimit(tx: Queryable, accountId: string, message: Message, decisionId: string, action: NewAction): Promise<string | null> {
  if (action.verdict === "skip") return null;
  if (action.onceOnly && (await ruleAnsweredThread(tx, accountId, message, action.ruleId))) return ALREADY_ANSWERED;
  for (const field of action.filled ?? []) {
    if (!field.newName || !field.result) continue;
    if (!(await claimNewName(tx, { accountId, name: field.result, kind: field.kind, ruleName: action.ruleName, decisionId }))) return `The AI already added ${NEW_NAMES_PER_DAY} new names to your mailbox today, so “${field.result}” was not added`;
  }
  return null;
}

/** `from`: the place of the first one, after those the decision has already. Policy's verdict as stored: "ask" is remembered in `asked` and `ask_reason` for good, whatever a person decides later. */
export async function insertActions(tx: Queryable, accountId: string, message: Message, decisionId: string, actions: NewAction[], from = 0): Promise<void> {
  // Taken before the lock on new names, whatever the order of the actions, so two emails cannot wait for each other.
  if (actions.some((action) => action.onceOnly && action.verdict !== "skip")) await tx.query("select pg_advisory_xact_lock(hashtext('answers:' || $1 || ':' || $2))", [accountId, message.threadId]);
  if (actions.some((action) => action.autoCap)) await tx.query("select pg_advisory_xact_lock(hashtext('auto-mode:' || $1))", [accountId]);
  for (const [position, planned] of actions.entries()) {
    const over = await overLimit(tx, accountId, message, decisionId, planned);
    // Counted under the lock, so emails handled side by side cannot each believe they are the last one allowed.
    const full = !over && planned.autoCap !== undefined && (await autoModeSends(tx, accountId)) >= planned.autoCap;
    const action: NewAction = over ? { ...planned, verdict: "skip", reason: over, autoCap: undefined }
      : full ? { ...planned, verdict: "ask", reason: `Auto mode already sent its ${planned.autoCap} emails for 24 hours`, autoCap: undefined } : planned;
    const later = action.verdict === "apply" && action.delayMinutes > 0;
    const status = later ? "scheduled" : action.verdict === "apply" ? "pending" : action.verdict === "ask" ? "awaiting_approval" : "skipped";
    const asked = action.verdict === "ask";
    const id = randomUUID();
    const runAt = later ? new Date(Date.now() + action.delayMinutes * 60_000) : null;
    await tx.query(
      `insert into actions_log (id, decision_id, position, type, tier, params, status, policy_reason, asked, ask_reason, rule_id, rule_name, delay_minutes, cancel_if, run_at, filled, auto_mode)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [id, decisionId, from + position, action.type, TIER[action.type], JSON.stringify(action.params), status, action.reason, asked, asked ? action.reason : null,
        action.ruleId, action.ruleName, action.delayMinutes, action.cancelIf, runAt, action.filled?.length ? JSON.stringify(action.filled) : null, action.autoCap !== undefined],
    );
    if (runAt) await enqueueScheduled(tx, id, runAt);
  }
}

export async function insertMatches(tx: Queryable, decisionId: string, matches: RuleMatch[]): Promise<void> {
  for (const [position, match] of matches.entries()) {
    await tx.query(
      "insert into decision_rules (decision_id, position, rule_id, rule_name, source, reason, confidence, origin) values ($1,$2,$3,$4,$5,$6,$7,$8)",
      [decisionId, position, match.rule.id, match.rule.name, match.source, match.reason, match.confidence, match.source === "thread" ? originOf(match) : null],
    );
  }
}

/**
 * Write the decision for a message, with its actions, in one transaction.
 *
 * First time: insert. Returns null when another worker got there first.
 * Reprocess (`replaceId` set): replace the earlier decision in place, keeping
 * its id and its date and adding the new model usage to the old. The row is
 * locked and checked again first, so a decision that has gained actions, or
 * is no longer "no rule matched"/"skipped", is never replaced (returns null).
 */
async function writeDecision(
  db: Db, message: Message, accountId: string, values: DecisionValues, actions: NewAction[], replaceId: string | null, matches: RuleMatch[] = [],
): Promise<string | null> {
  const heldBack = values.heldBack?.length ? JSON.stringify(values.heldBack) : null;
  return db.tx(async (tx) => {
    if (replaceId) {
      const still = await tx.query(`select d.id from decisions d where d.id = $1 and ${REPROCESSABLE} for update of d`, [replaceId]);
      if (still.length === 0) return null;
      await tx.query(
        `update decisions set thread_id = $2, from_email = $3, subject = $4, rule_id = $5, rule_name = $6, source = $7, reason = $8, confidence = $9,
           model = coalesce($10, model), tokens_in = tokens_in + $11, tokens_out = tokens_out + $12, status = $13,
           reprocessed_at = now(), reprocess_count = reprocess_count + 1,
           received_at = $14, held_back = $15
         where id = $1`,
        [replaceId, message.threadId, message.from.email, message.subject, values.ruleId, values.ruleName, values.source, values.reason, values.confidence,
          values.model, values.tokensIn, values.tokensOut, values.status, message.receivedAt, heldBack],
      );
      await insertMatches(tx, replaceId, matches);
      await insertActions(tx, accountId, message, replaceId, actions);
      return replaceId;
    }
    const id = randomUUID();
    const rows = await tx.query(
      `insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, rule_id, rule_name, source, reason, confidence, model, tokens_in, tokens_out, status, received_at, held_back, auto_sent)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) on conflict (mail_account_id, message_id) do nothing returning id`,
      [id, accountId, message.id, message.threadId, message.from.email, message.subject, values.ruleId, values.ruleName, values.source, values.reason, values.confidence,
        values.model, values.tokensIn, values.tokensOut, values.status, message.receivedAt, heldBack, message.isOutbound && isAutoReply(message)],
    );
    if (rows.length === 0) return null;
    await insertMatches(tx, id, matches);
    await insertActions(tx, accountId, message, id, actions);
    return id;
  });
}

const NOTHING = { ruleId: null, ruleName: null, source: null, confidence: null, model: null, tokensIn: 0, tokensOut: 0 } as const;

/**
 * Plan one message and run what policy allows. Safe to run twice for the same
 * message: the decision row is unique per (account, message), and a retry
 * resumes the actions that had not finished.
 *
 * With `payload.reprocess`, a message whose decision is "no rule matched" or
 * "skipped" with no actions is planned again and the decision replaced
 * atomically; a message with any action is never planned twice.
 */
export async function processMessage(engine: Engine, payload: ProcessMessagePayload, job?: Job): Promise<void> {
  const { db } = engine;
  const account = await getAccount(db, payload.accountId);
  if (!account || account.status !== "active") return;

  const existing = (await db.query<{ id: string }>("select id from decisions where mail_account_id = $1 and message_id = $2", [account.id, payload.messageId]))[0];
  const replaceId =
    payload.reprocess && existing && (await db.query(`select 1 from decisions d where d.id = $1 and ${REPROCESSABLE}`, [existing.id])).length > 0 ? existing.id : null;
  let decisionId = existing?.id;

  if (!decisionId || replaceId) {
    const provider = engine.providerFor(account);
    const retry = !isFinalAttempt(job);
    const message = await withContext({ db, account, mail: provider, retry, message: await enrichMessage({ engine, account, message: await provider.getMessage(payload.messageId) }) });
    const reprocessed = replaceId !== null;
    const hooks = (id: string | null, plan: Plan | null) => runMessageHooks({ engine, account, message, decisionId: id, plan, ...(reprocessed ? { reprocessed } : {}) });

    if (message.isOutbound) {
      // The owner's own mail is never planned, so there is nothing a reprocess could change.
      if (reprocessed) return;
      await writeDecision(db, message, account.id, { ...NOTHING, reason: SENT_BY_OWNER, status: "skipped" }, [], null);
      await hooks(null, null);
      return;
    }

    const forAccount = await accountEngine(engine, account.id);
    const planner = forAccount.overBudget ? forAccount.planner : withDraftContext(withFieldSupport(forAccount.planner, { db, account, mail: provider, retry }), { engine, account });
    let plan: Plan;
    try {
      plan = await planMessage(message, await listRulesForMatching(db, account.id), await listPatterns(db, account.id), planner);
    } catch (error) {
      if (!(error instanceof BudgetReached)) throw error;
      // Fixed-condition rules never reach a model, so only AI-dependent mail lands here.
      const written = await writeDecision(db, message, account.id, { ...NOTHING, reason: `${error.why}, so this email was not checked by AI`, status: "skipped" }, [], replaceId);
      if (written) await hooks(null, null);
      return;
    }
    const usage = { model: plan.usage?.model ?? null, tokensIn: plan.usage?.tokensIn ?? 0, tokensOut: plan.usage?.tokensOut ?? 0 };

    if (!plan.matched) {
      const written = await writeDecision(db, message, account.id, { ...NOTHING, ...usage, reason: plan.reason, status: "no_match", heldBack: plan.heldBack }, [], replaceId);
      if (written) await hooks(null, plan);
      return;
    }

    const matches = plan.matches ?? [plan];
    const actions = await decideActions(db, account.id, message, plan, forAccount);
    const written = await writeDecision(
      db, message, account.id,
      { ruleId: plan.rule.id, ruleName: plan.rule.name, source: plan.source, reason: plan.reason, confidence: plan.confidence, ...usage, status: "planned", heldBack: plan.heldBack },
      actions, replaceId, matches,
    );
    if (!written) return; // another worker got here first, or the decision may no longer be replaced
    decisionId = written;
    await hooks(written, plan);
  }

  const provider = engine.providerFor(account);
  const actions = await db.query<ActionRow>("select * from actions_log where decision_id = $1 and status in ('pending','executing') order by position", [decisionId]);
  // A decision with no actions at all keeps its status: a duplicate job must not turn "no rule matched" into "skipped".
  if (actions.length === 0 && (await db.query("select 1 from actions_log where decision_id = $1 limit 1", [decisionId])).length === 0) return;
  try {
    for (const action of actions) await executeAction(engine, provider, account, payload.messageId, action, isFinalAttempt(job));
  } finally {
    await refreshDecisionStatus(db, decisionId);
  }
}

/** What policy makes of each action of a plan: run it, ask first, or leave it. */
export async function decideActions(
  db: Db, accountId: string, message: Message, plan: Extract<Plan, { matched: true }>, forAccount: Pick<Awaited<ReturnType<typeof accountEngine>>, "confidenceThreshold" | "auto">,
): Promise<NewAction[]> {
  const ctx: PolicyContext = {
    confidenceThreshold: forAccount.confidenceThreshold,
    leadsSentToday: Number((await db.query("select count(*)::int as n from leads_contacted where mail_account_id = $1 and contacted_at >= date_trunc('day', now())", [accountId]))[0].n),
    leadAlreadyContacted: plan.lead
      ? (await db.query("select 1 from leads_contacted where mail_account_id = $1 and email = $2", [accountId, plan.lead.email])).length > 0
      : false,
    auto: forAccount.auto,
  };
  const matches = plan.matches ?? [plan];
  return plan.actions.map((action) => {
    const { rule } = matches.find((match) => match.rule.id === action.ruleId) ?? plan;
    return {
      type: action.type, params: action.params, ...decideVerdict(action, plan, message, ctx, forAccount.auto?.dailyCap),
      ruleId: rule.id, ruleName: rule.name, delayMinutes: action.delayMinutes ?? 0, cancelIf: action.cancelIf ?? [], filled: action.filled,
      onceOnly: rule.answerEveryTime === false && (action.type === "reply" || action.type === "draft_reply"),
    };
  });
}

function decideVerdict(action: PlannedAction, plan: Extract<Plan, { matched: true }>, message: Message, ctx: PolicyContext, cap?: number): Pick<NewAction, "verdict" | "reason" | "autoCap"> {
  const { verdict, reason, auto } = decideAction(action, plan, message, ctx);
  return { verdict, reason, ...(auto ? { autoCap: cap ?? 0 } : {}) };
}

export function createHandlers(engine: Engine): Handlers {
  const extra = Object.fromEntries(Object.entries(featureHandlers()).map(([type, handler]) => [type, (job: Job) => handler(engine, job)]));
  return {
    ...extra,
    "process-message": (job) => processMessage(engine, job.payload as any, job),
    "execute-action": (job) => executeApproved(engine, job.payload as any, job),
    "run-scheduled-action": (job) => runScheduledAction(engine, job.payload as any, job),
    "undo-action": (job) => undoAction(engine, job.payload as any),
  };
}
