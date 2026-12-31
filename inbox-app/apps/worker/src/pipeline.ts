import { randomUUID } from "node:crypto";
import { decideAction, planMessage, TIER, type PlannerDeps, type PolicyContext } from "@app/core";
import {
  createSandboxStore, getAccount, listPatterns, listRules, loadEngineSettings, refreshDecisionStatus,
  type Db, type Handlers, type Job, type MailAccount,
} from "@app/db";
import { ComposioGmailProvider, SandboxMailProvider, type Inverse, type MailProvider } from "@app/mail";
import "./features";
import { featureHandlers, runMessageHooks } from "./hooks";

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

/**
 * Plan one message and run what policy allows. Safe to run twice for the same
 * message: the decision row is unique per (account, message), and a retry
 * resumes the actions that had not finished.
 */
export async function processMessage(engine: Engine, payload: { accountId: string; messageId: string }, job?: Job): Promise<void> {
  const { db } = engine;
  const account = await getAccount(db, payload.accountId);
  if (!account || account.status !== "active") return;

  const existing = (await db.query<{ id: string }>("select id from decisions where mail_account_id = $1 and message_id = $2", [account.id, payload.messageId]))[0];
  let decisionId = existing?.id;

  if (!decisionId) {
    const provider = engine.providerFor(account);
    const message = await provider.getMessage(payload.messageId);
    const base = [account.id, message.id, message.threadId, message.from.email, message.subject] as const;
    const insertDecision = `insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, rule_id, rule_name, source, reason, confidence, model, tokens_in, tokens_out, status)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) on conflict (mail_account_id, message_id) do nothing returning id`;

    if (message.isOutbound) {
      await db.query(insertDecision, [randomUUID(), ...base, null, null, null, "Sent by the account owner", null, null, 0, 0, "skipped"]);
      await runMessageHooks({ engine, account, message, decisionId: null, plan: null });
      return;
    }

    const forAccount = await accountEngine(engine, account.id);
    let plan: Awaited<ReturnType<typeof planMessage>>;
    try {
      plan = await planMessage(message, await listRules(db, account.id), await listPatterns(db, account.id), forAccount.planner);
    } catch (error) {
      if (!(error instanceof BudgetReached)) throw error;
      // Fixed-condition rules never reach a model, so only AI-dependent mail lands here.
      await db.query(insertDecision, [randomUUID(), ...base, null, null, null, "Daily AI budget reached, so this email was not checked by AI", null, null, 0, 0, "skipped"]);
      await runMessageHooks({ engine, account, message, decisionId: null, plan: null });
      return;
    }
    const usage = plan.usage;

    if (!plan.matched) {
      await db.query(insertDecision, [randomUUID(), ...base, null, null, null, plan.reason, null, usage?.model ?? null, usage?.tokensIn ?? 0, usage?.tokensOut ?? 0, "no_match"]);
      await runMessageHooks({ engine, account, message, decisionId: null, plan });
      return;
    }

    const ctx: PolicyContext = {
      confidenceThreshold: forAccount.confidenceThreshold,
      leadsSentToday: Number((await db.query("select count(*)::int as n from leads_contacted where mail_account_id = $1 and contacted_at >= date_trunc('day', now())", [account.id]))[0].n),
      leadAlreadyContacted: plan.lead
        ? (await db.query("select 1 from leads_contacted where mail_account_id = $1 and email = $2", [account.id, plan.lead.email])).length > 0
        : false,
    };

    const id = randomUUID();
    const created = await db.tx(async (tx) => {
      const rows = await tx.query(insertDecision, [
        id, ...base, plan.rule.id, plan.rule.name, plan.source, plan.reason, plan.confidence,
        usage?.model ?? null, usage?.tokensIn ?? 0, usage?.tokensOut ?? 0, "planned",
      ]);
      if (rows.length === 0) return false; // another worker got here first
      for (const [position, action] of plan.actions.entries()) {
        const { verdict, reason } = decideAction(action, plan, message, ctx);
        const status = verdict === "apply" ? "pending" : verdict === "ask" ? "awaiting_approval" : "skipped";
        await tx.query(
          "insert into actions_log (id, decision_id, position, type, tier, params, status, policy_reason) values ($1,$2,$3,$4,$5,$6,$7,$8)",
          [randomUUID(), id, position, action.type, TIER[action.type], JSON.stringify(action.params), status, reason],
        );
      }
      return true;
    });
    if (!created) return;
    decisionId = id;
    await runMessageHooks({ engine, account, message, decisionId: id, plan });
  }

  const provider = engine.providerFor(account);
  const actions = await db.query<ActionRow>("select * from actions_log where decision_id = $1 and status in ('pending','executing') order by position", [decisionId]);
  try {
    for (const action of actions) await executeAction(engine, provider, account, payload.messageId, action, isFinalAttempt(job));
  } finally {
    await refreshDecisionStatus(db, decisionId);
  }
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
