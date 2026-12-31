import { randomUUID } from "node:crypto";
import { decideAction, planMessage, TIER, type Message, type Plan, type PlannerDeps, type PolicyContext } from "@app/core";
import {
  createSandboxStore, getAccount, listPatterns, listRules, loadEngineSettings, refreshDecisionStatus, REPROCESSABLE,
  type Db, type Handlers, type Job, type MailAccount, type Queryable,
} from "@app/db";
import { ComposioGmailProvider, SandboxMailProvider, type Inverse, type MailProvider } from "@app/mail";
import "./features";
import { featureHandlers, runMessageHooks, withDraftContext } from "./hooks";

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
};

/** Thrown in place of a model call once an account has used its daily token budget. */
export class BudgetReached extends Error {
  constructor() {
    super("Daily AI budget reached");
  }
}

/**
 * What to use for one account: its saved confidence threshold and models, and
 * model steps that refuse to run once its daily token budget is spent.
 */
export async function accountEngine(engine: Engine, accountId: string): Promise<{ planner: PlannerDeps; confidenceThreshold: number; overBudget: boolean }> {
  const deployment = engine.deploymentModels ?? { classifyModel: "", draftModel: "" };
  const settings = await loadEngineSettings(engine.db, accountId, deployment);
  const custom = settings.classifyModel !== deployment.classifyModel || settings.draftModel !== deployment.draftModel;
  let planner = custom && engine.plannerFor ? engine.plannerFor({ classifyModel: settings.classifyModel, draftModel: settings.draftModel }) : engine.planner;
  if (settings.overBudget) {
    const stop = async (): Promise<never> => {
      throw new BudgetReached();
    };
    planner = { classify: stop, extractLead: stop, draftReply: stop };
  }
  return { planner, confidenceThreshold: settings.confidenceThreshold, overBudget: settings.overBudget };
}

export function defaultProviderFor(db: Db, env: Record<string, string | undefined> = process.env) {
  return (account: MailAccount): MailProvider => {
    if (account.provider === "sandbox") return new SandboxMailProvider(createSandboxStore(db, account.id), account.email);
    if (account.provider === "composio") {
      if (!env.COMPOSIO_API_KEY || !account.external_id) throw new Error("Composio is not configured for this account");
      return new ComposioGmailProvider({ apiKey: env.COMPOSIO_API_KEY, userId: account.user_id, connectedAccountId: account.external_id, ownerEmail: account.email });
    }
    throw new Error(`Unknown mail provider: ${account.provider}`);
  };
}

type ActionRow = { id: string; decision_id: string; type: keyof typeof TIER; tier: number; params: Record<string, string>; status: string };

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
  model: string | null; tokensIn: number; tokensOut: number; status: string;
};
type NewAction = { type: keyof typeof TIER; params: Record<string, string>; verdict: string; reason: string };

/** Policy's verdict as stored: "ask" is remembered in `asked` and `ask_reason` for good, whatever a person decides later. */
async function insertActions(tx: Queryable, decisionId: string, actions: NewAction[]): Promise<void> {
  for (const [position, action] of actions.entries()) {
    const status = action.verdict === "apply" ? "pending" : action.verdict === "ask" ? "awaiting_approval" : "skipped";
    const asked = action.verdict === "ask";
    await tx.query(
      "insert into actions_log (id, decision_id, position, type, tier, params, status, policy_reason, asked, ask_reason) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
      [randomUUID(), decisionId, position, action.type, TIER[action.type], JSON.stringify(action.params), status, action.reason, asked, asked ? action.reason : null],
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
  db: Db, message: Message, accountId: string, values: DecisionValues, actions: NewAction[], replaceId: string | null,
): Promise<string | null> {
  return db.tx(async (tx) => {
    if (replaceId) {
      const still = await tx.query(`select d.id from decisions d where d.id = $1 and ${REPROCESSABLE} for update of d`, [replaceId]);
      if (still.length === 0) return null;
      await tx.query(
        `update decisions set thread_id = $2, from_email = $3, subject = $4, rule_id = $5, rule_name = $6, source = $7, reason = $8, confidence = $9,
           model = coalesce($10, model), tokens_in = tokens_in + $11, tokens_out = tokens_out + $12, status = $13,
           reprocessed_at = now(), reprocess_count = reprocess_count + 1
         where id = $1`,
        [replaceId, message.threadId, message.from.email, message.subject, values.ruleId, values.ruleName, values.source, values.reason, values.confidence,
          values.model, values.tokensIn, values.tokensOut, values.status],
      );
      await insertActions(tx, replaceId, actions);
      return replaceId;
    }
    const id = randomUUID();
    const rows = await tx.query(
      `insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, rule_id, rule_name, source, reason, confidence, model, tokens_in, tokens_out, status)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) on conflict (mail_account_id, message_id) do nothing returning id`,
      [id, accountId, message.id, message.threadId, message.from.email, message.subject, values.ruleId, values.ruleName, values.source, values.reason, values.confidence,
        values.model, values.tokensIn, values.tokensOut, values.status],
    );
    if (rows.length === 0) return null;
    await insertActions(tx, id, actions);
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
    const message = await provider.getMessage(payload.messageId);
    const reprocessed = replaceId !== null;
    const hooks = (id: string | null, plan: Plan | null) => runMessageHooks({ engine, account, message, decisionId: id, plan, ...(reprocessed ? { reprocessed } : {}) });

    if (message.isOutbound) {
      // The owner's own mail is never planned, so there is nothing a reprocess could change.
      if (reprocessed) return;
      await writeDecision(db, message, account.id, { ...NOTHING, reason: "Sent by the account owner", status: "skipped" }, [], null);
      await hooks(null, null);
      return;
    }

    const forAccount = await accountEngine(engine, account.id);
    const planner = forAccount.overBudget ? forAccount.planner : withDraftContext(forAccount.planner, { engine, account });
    let plan: Plan;
    try {
      plan = await planMessage(message, await listRules(db, account.id), await listPatterns(db, account.id), planner);
    } catch (error) {
      if (!(error instanceof BudgetReached)) throw error;
      // Fixed-condition rules never reach a model, so only AI-dependent mail lands here.
      const written = await writeDecision(db, message, account.id, { ...NOTHING, reason: "Daily AI budget reached, so this email was not checked by AI", status: "skipped" }, [], replaceId);
      if (written) await hooks(null, null);
      return;
    }
    const usage = { model: plan.usage?.model ?? null, tokensIn: plan.usage?.tokensIn ?? 0, tokensOut: plan.usage?.tokensOut ?? 0 };

    if (!plan.matched) {
      const written = await writeDecision(db, message, account.id, { ...NOTHING, ...usage, reason: plan.reason, status: "no_match" }, [], replaceId);
      if (written) await hooks(null, plan);
      return;
    }

    const ctx: PolicyContext = {
      confidenceThreshold: forAccount.confidenceThreshold,
      leadsSentToday: Number((await db.query("select count(*)::int as n from leads_contacted where mail_account_id = $1 and contacted_at >= date_trunc('day', now())", [account.id]))[0].n),
      leadAlreadyContacted: plan.lead
        ? (await db.query("select 1 from leads_contacted where mail_account_id = $1 and email = $2", [account.id, plan.lead.email])).length > 0
        : false,
    };
    const actions: NewAction[] = plan.actions.map((action) => ({ type: action.type, params: action.params, ...decideVerdict(action, plan, message, ctx) }));
    const written = await writeDecision(
      db, message, account.id,
      { ruleId: plan.rule.id, ruleName: plan.rule.name, source: plan.source, reason: plan.reason, confidence: plan.confidence, ...usage, status: "planned" },
      actions, replaceId,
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

function decideVerdict(...args: Parameters<typeof decideAction>): { verdict: string; reason: string } {
  const { verdict, reason } = decideAction(...args);
  return { verdict, reason };
}

const isFinalAttempt = (job?: Job) => !job || job.attempts >= job.max_attempts;

/**
 * Run one action. Reversible actions are idempotent and retried on failure.
 * Outbound actions are attempted at most once: if a previous run was
 * interrupted mid-send, the action is marked "unknown" rather than risk a
 * duplicate email.
 */
async function executeAction(engine: Engine, provider: MailProvider, account: MailAccount, messageId: string, action: ActionRow, finalAttempt: boolean): Promise<void> {
  const { db } = engine;
  const outbound = action.tier === 2;
  const set = (status: string, extra: { error?: string | null; inverse?: Inverse | null; result?: unknown } = {}) =>
    db.query(
      `update actions_log set status = $2, error = $3, inverse = $4, result = $5,
         applied_at = case when $2 = 'applied' then now() else applied_at end where id = $1`,
      [action.id, status, extra.error ?? null, extra.inverse ? JSON.stringify(extra.inverse) : null, extra.result ? JSON.stringify(extra.result) : null],
    );

  if (action.status === "executing" && outbound) {
    await set("unknown", { error: "Interrupted while sending. Not retried, to avoid sending twice. Check the Sent folder." });
    return;
  }

  // Reserve the lead before sending, so two jobs can never email the same lead.
  if (action.type === "send_lead_email") {
    const reserved = await db.tx(async (tx) => {
      const rows = await tx.query(
        "insert into leads_contacted (mail_account_id, email, action_id) values ($1, $2, $3) on conflict do nothing returning email",
        [account.id, action.params.to!.toLowerCase(), action.id],
      );
      if (rows.length > 0) await tx.query("update actions_log set status = 'executing' where id = $1", [action.id]);
      return rows.length > 0;
    });
    if (!reserved) {
      await db.query("update actions_log set status = 'skipped', policy_reason = 'This lead was already contacted' where id = $1", [action.id]);
      return;
    }
  } else {
    await db.query("update actions_log set status = 'executing' where id = $1", [action.id]);
  }

  try {
    const { params } = action;
    switch (action.type) {
      case "label":
        return void (await set("applied", { inverse: await provider.addLabel(messageId, params.label ?? "Labelled") }));
      case "archive":
        return void (await set("applied", { inverse: await provider.archive(messageId) }));
      case "mark_read":
        return void (await set("applied", { inverse: await provider.markRead(messageId) }));
      case "star":
        return void (await set("applied", { inverse: await provider.star(messageId) }));
      case "draft_reply": {
        const draft = await provider.createDraft(messageId, params.body ?? "");
        return void (await set("applied", { inverse: draft.inverse, result: { draftId: draft.draftId } }));
      }
      case "reply":
        return void (await set("applied", { result: await provider.reply(messageId, params.body ?? "") }));
      case "forward":
        return void (await set("applied", { result: await provider.forward(messageId, params.to!) }));
      case "send_lead_email":
        return void (await set("applied", { result: await provider.send({ to: params.to!, subject: params.subject ?? "", body: params.body ?? "" }) }));
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (outbound || finalAttempt) {
      // Outbound: never auto-retried. Reversible: out of attempts.
      await set("failed", { error: message });
      return;
    }
    await set("pending", { error: message });
    throw error; // the job retries with backoff
  }
}

async function loadAction(db: Db, actionId: string) {
  return (
    await db.query<ActionRow & { inverse: Inverse | null; undone_at: Date | null; mail_account_id: string; message_id: string }>(
      `select a.*, d.mail_account_id, d.message_id from actions_log a join decisions d on d.id = a.decision_id where a.id = $1`,
      [actionId],
    )
  )[0];
}

/** Run an action the user approved in the review queue. */
export async function executeApproved(engine: Engine, payload: { actionId: string }, job?: Job): Promise<void> {
  const action = await loadAction(engine.db, payload.actionId);
  if (!action || !["pending", "executing"].includes(action.status)) return;
  const account = await getAccount(engine.db, action.mail_account_id);
  if (!account) return;
  try {
    await executeAction(engine, engine.providerFor(account), account, action.message_id, action, isFinalAttempt(job));
  } finally {
    await refreshDecisionStatus(engine.db, action.decision_id);
  }
}

/** Reverse an applied, reversible action. */
export async function undoAction(engine: Engine, payload: { actionId: string }): Promise<void> {
  const action = await loadAction(engine.db, payload.actionId);
  if (!action || action.status !== "applied" || !action.inverse || action.undone_at) return;
  const account = await getAccount(engine.db, action.mail_account_id);
  if (!account) return;
  await engine.providerFor(account).applyInverse(action.inverse);
  await engine.db.query("update actions_log set status = 'undone', undone_at = now() where id = $1", [action.id]);
  await refreshDecisionStatus(engine.db, action.decision_id);
}

export function createHandlers(engine: Engine): Handlers {
  const extra = Object.fromEntries(Object.entries(featureHandlers()).map(([type, handler]) => [type, (job: Job) => handler(engine, job)]));
  return {
    ...extra,
    "process-message": (job) => processMessage(engine, job.payload as any, job),
    "execute-action": (job) => executeApproved(engine, job.payload as any, job),
    "undo-action": (job) => undoAction(engine, job.payload as any),
  };
}
