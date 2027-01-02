import type { Queryable } from "./db";
import { aiLimitReached } from "./billing/limits";

export type AccountSettings = {
  displayName: string | null;
  /** IANA time zone name, for example "Europe/Berlin". */
  timezone: string;
  /** Below this model confidence, even reversible actions wait for approval. */
  confidenceThreshold: number;
  /** Null: use the deployment's model. */
  classifyModel: string | null;
  draftModel: string | null;
  /** Tokens per day (in the account's time zone). Null: no per-account budget. */
  dailyTokenBudget: number | null;
  /** On: emails of a rule the AI chose may go out without approval, for rules that may send. See core's policy.ts. */
  autoMode: boolean;
  /** How sure the AI must be of the rule before that happens. */
  autoModeConfidence: number;
  /** The most emails auto mode sends in 24 hours; after that they wait for approval. */
  autoModeDailyCap: number;
  /** Null until the user saves something. */
  updatedAt: Date | null;
};

export type AccountSettingsPatch = Partial<Omit<AccountSettings, "updatedAt">>;

export const SETTINGS_LIMITS = {
  /** Lower than 0.5 would let the AI act on a coin flip; higher than 0.95 would send almost everything to review. */
  confidenceThreshold: { min: 0.5, max: 0.95, default: 0.7 },
  dailyTokenBudget: { min: 1_000, max: 50_000_000 },
  autoModeConfidence: { min: 0.8, max: 0.99, default: 0.9 },
  autoModeDailyCap: { min: 1, max: 200, default: 20 },
  displayName: { max: 80 },
  modelName: { max: 100 },
} as const;

export const DEFAULT_ACCOUNT_SETTINGS: AccountSettings = {
  displayName: null,
  timezone: "UTC",
  confidenceThreshold: SETTINGS_LIMITS.confidenceThreshold.default,
  classifyModel: null,
  draftModel: null,
  dailyTokenBudget: null,
  autoMode: false,
  autoModeConfidence: SETTINGS_LIMITS.autoModeConfidence.default,
  autoModeDailyCap: SETTINGS_LIMITS.autoModeDailyCap.default,
  updatedAt: null,
};

/** Thrown by updateAccountSettings when a value is not acceptable. `issues` maps a field to a plain message. */
export class SettingsError extends Error {
  constructor(public issues: Record<string, string>) {
    super(Object.values(issues).join(" "));
    this.name = "SettingsError";
  }
}

export function isValidTimezone(value: string): boolean {
  if (!value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

// Provider-style model ids: "openai/gpt-4o-mini", "claude-sonnet-5-6", "meta/llama-3.1:free".
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:\/-]*$/;

/** Check a patch and return it cleaned (trimmed, empty text as null). Throws SettingsError. */
export function validateSettingsPatch(patch: AccountSettingsPatch): AccountSettingsPatch {
  const issues: Record<string, string> = {};
  const clean: AccountSettingsPatch = {};
  const limits = SETTINGS_LIMITS;

  if (patch.displayName !== undefined) {
    const name = typeof patch.displayName === "string" ? patch.displayName.trim() : patch.displayName;
    if (name !== null && typeof name !== "string") issues.displayName = "The name must be text.";
    else if (name && name.length > limits.displayName.max) issues.displayName = `Keep the name under ${limits.displayName.max} characters.`;
    else clean.displayName = name || null;
  }

  if (patch.timezone !== undefined) {
    if (typeof patch.timezone !== "string" || !isValidTimezone(patch.timezone.trim())) issues.timezone = "Choose a time zone from the list.";
    else clean.timezone = patch.timezone.trim();
  }

  if (patch.confidenceThreshold !== undefined) {
    const value = patch.confidenceThreshold;
    const { min, max } = limits.confidenceThreshold;
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) issues.confidenceThreshold = `Choose a value from ${min} to ${max}.`;
    else clean.confidenceThreshold = Math.round(value * 100) / 100;
  }

  for (const key of ["classifyModel", "draftModel"] as const) {
    if (patch[key] === undefined) continue;
    const raw = patch[key];
    const value = typeof raw === "string" ? raw.trim() : raw;
    if (value === null || value === "") clean[key] = null;
    else if (typeof value !== "string" || value.length > limits.modelName.max || !MODEL_NAME.test(value)) {
      issues[key] = "Enter a model id such as openai/gpt-4o-mini, or leave it empty to use the default.";
    } else clean[key] = value;
  }

  if (patch.dailyTokenBudget !== undefined) {
    const value = patch.dailyTokenBudget;
    const { min, max } = limits.dailyTokenBudget;
    if (value === null) clean.dailyTokenBudget = null;
    else if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
      issues.dailyTokenBudget = `Enter a whole number from ${min.toLocaleString("en")} to ${max.toLocaleString("en")}, or leave it empty for no budget.`;
    } else clean.dailyTokenBudget = value;
  }

  if (patch.autoMode !== undefined) {
    if (typeof patch.autoMode !== "boolean") issues.autoMode = "Auto mode is either on or off.";
    else clean.autoMode = patch.autoMode;
  }
  if (patch.autoModeConfidence !== undefined) {
    const value = patch.autoModeConfidence;
    const { min, max } = limits.autoModeConfidence;
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) issues.autoModeConfidence = `Choose a value from ${min} to ${max}.`;
    else clean.autoModeConfidence = Math.round(value * 100) / 100;
  }
  if (patch.autoModeDailyCap !== undefined) {
    const value = patch.autoModeDailyCap;
    const { min, max } = limits.autoModeDailyCap;
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) issues.autoModeDailyCap = `Enter a whole number from ${min} to ${max}.`;
    else clean.autoModeDailyCap = value;
  }

  if (Object.keys(issues).length) throw new SettingsError(issues);
  return clean;
}

function rowToSettings(row: any): AccountSettings {
  const d = DEFAULT_ACCOUNT_SETTINGS;
  const { min, max } = SETTINGS_LIMITS.confidenceThreshold;
  const threshold = Number(row.confidence_threshold);
  return {
    displayName: row.display_name ?? null,
    timezone: isValidTimezone(row.timezone) ? row.timezone : d.timezone,
    // real is single precision: 0.7 comes back as 0.699999988. Round to what was saved; clamp in case the row was edited by hand.
    confidenceThreshold: Number.isFinite(threshold) ? Math.min(max, Math.max(min, Math.round(threshold * 100) / 100)) : d.confidenceThreshold,
    classifyModel: row.classify_model || null,
    draftModel: row.draft_model || null,
    dailyTokenBudget: row.daily_token_budget ?? null,
    autoMode: row.auto_mode === true,
    autoModeConfidence: Math.round(Number(row.auto_mode_confidence) * 100) / 100,
    autoModeDailyCap: row.auto_mode_daily_cap,
    updatedAt: row.updated_at ?? null,
  };
}

/** The account's settings, with defaults for anything never saved. Never throws for a missing row. */
export async function getAccountSettings(db: Queryable, accountId: string): Promise<AccountSettings> {
  const row = (await db.query("select * from account_settings where mail_account_id = $1", [accountId]))[0];
  return row ? rowToSettings(row) : { ...DEFAULT_ACCOUNT_SETTINGS };
}

/** Save the given fields (others keep their value) and return the full settings. Throws SettingsError on a bad value. */
export async function updateAccountSettings(db: Queryable, accountId: string, patch: AccountSettingsPatch): Promise<AccountSettings> {
  const clean = validateSettingsPatch(patch);
  const next = { ...(await getAccountSettings(db, accountId)), ...clean };
  const rows = await db.query(
    `insert into account_settings (mail_account_id, display_name, timezone, confidence_threshold, classify_model, draft_model, daily_token_budget, auto_mode, auto_mode_confidence, auto_mode_daily_cap)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     on conflict (mail_account_id) do update set display_name = excluded.display_name, timezone = excluded.timezone,
       confidence_threshold = excluded.confidence_threshold, classify_model = excluded.classify_model,
       draft_model = excluded.draft_model, daily_token_budget = excluded.daily_token_budget,
       auto_mode = excluded.auto_mode, auto_mode_confidence = excluded.auto_mode_confidence, auto_mode_daily_cap = excluded.auto_mode_daily_cap, updated_at = now()
     returning *`,
    [accountId, next.displayName, next.timezone, next.confidenceThreshold, next.classifyModel, next.draftModel, next.dailyTokenBudget, next.autoMode, next.autoModeConfidence, next.autoModeDailyCap],
  );
  return rowToSettings(rows[0]);
}

/**
 * Every table that records model use, as (account, time, tokens). A feature
 * that calls a model adds its table here, or its use escapes the daily budget.
 * The reply classifier is the one known gap: it does not record its tokens.
 */
const MODEL_USE = [
  "select mail_account_id, created_at, tokens_in + tokens_out as tokens from decisions",
  "select mail_account_id, created_at, tokens_in + tokens_out from rule_drafts",
  "select t.mail_account_id, m.created_at, m.tokens_in + m.tokens_out from assistant_messages m join assistant_threads t on t.id = m.thread_id",
  "select mail_account_id, created_at, tokens_in + tokens_out from reply_followups",
  "select r.mail_account_id, r.created_at, x.tokens_in + x.tokens_out from lab_results x join lab_runs r on r.id = x.run_id",
  "select mail_account_id, created_at, tokens_in + tokens_out from drafting_playground_runs",
  "select mail_account_id, created_at, tokens_in + tokens_out from style_learning_runs",
  "select mail_account_id, created_at, tokens_in + tokens_out from category_runs",
  "select mail_account_id, created_at, tokens_in + tokens_out from project_runs",
  "select mail_account_id, created_at, tokens_in + tokens_out from drive_checks",
  "select r.mail_account_id, x.created_at, x.tokens_in + x.tokens_out from eval_case_results x join eval_runs r on r.id = x.run_id",
  "select mail_account_id, created_at, tokens_in + tokens_out from meeting_briefs",
  "select mail_account_id, ended_at, tokens_in + tokens_out from meeting_recordings where ended_at is not null",
  "select mail_account_id, created_at, tokens_in + tokens_out from tool_calls",
  "select mail_account_id, created_at, tokens_in + tokens_out from mail_translations",
  "select mail_account_id, created_at, tokens_in + tokens_out from task_checks",
  "select mail_account_id, created_at, tokens_in + tokens_out from companion_turns",
  "select mail_account_id, created_at, tokens_in + tokens_out from browser_steps",
].join(" union all ");

/** Model tokens the account has used since midnight in its own time zone, across every feature that records them. */
export async function tokensUsedToday(db: Queryable, accountId: string, timezone = "UTC"): Promise<number> {
  const zone = isValidTimezone(timezone) ? timezone : "UTC";
  const rows = await db.query<{ tokens: number }>(
    `select coalesce(sum(tokens), 0)::int as tokens from (${MODEL_USE}) used
     where mail_account_id = $1 and created_at >= date_trunc('day', now() at time zone $2) at time zone $2`,
    [accountId, zone],
  );
  return rows[0]?.tokens ?? 0;
}

export type EngineSettings = {
  confidenceThreshold: number;
  classifyModel: string;
  draftModel: string;
  dailyTokenBudget: number | null;
  tokensUsedToday: number;
  /** True when a budget is set and today's use has reached it, or the plan's emails for the month are used up (billing/limits.ts): the worker should not call a model. */
  overBudget: boolean;
  /** Which of the two it is, as a sentence without its end, for the screens. Null when neither. */
  overBudgetWhy: string | null;
  /** Null: every email of a rule the AI chose waits for approval. */
  auto: { minConfidence: number; dailyCap: number } | null;
};
export const DAILY_BUDGET_REACHED = "Daily AI budget reached";
export const PLAN_EMAILS_USED_UP = "This month’s emails for the AI are used up on this plan";

/**
 * What the worker should use for one account: the saved settings, falling back
 * to the deployment's models. This is the single call pipeline.ts needs.
 */
export async function loadEngineSettings(
  db: Queryable,
  accountId: string,
  deployment: { classifyModel: string; draftModel: string },
): Promise<EngineSettings> {
  const settings = await getAccountSettings(db, accountId);
  const used = await tokensUsedToday(db, accountId, settings.timezone);
  // The plan first: when both are reached, tomorrow does not help.
  const overBudgetWhy = (await aiLimitReached(db, accountId)) ? PLAN_EMAILS_USED_UP : settings.dailyTokenBudget !== null && used >= settings.dailyTokenBudget ? DAILY_BUDGET_REACHED : null;
  return {
    confidenceThreshold: settings.confidenceThreshold,
    classifyModel: settings.classifyModel ?? deployment.classifyModel,
    draftModel: settings.draftModel ?? deployment.draftModel,
    dailyTokenBudget: settings.dailyTokenBudget,
    tokensUsedToday: used,
    overBudget: overBudgetWhy !== null,
    overBudgetWhy,
    auto: settings.autoMode ? { minConfidence: settings.autoModeConfidence, dailyCap: settings.autoModeDailyCap } : null,
  };
}

/** Emails allowed by auto mode alone in the last 24 hours. One held back or cancelled since does not count. */
export async function autoModeSends(db: Queryable, accountId: string): Promise<number> {
  const [row] = await db.query<{ n: number }>(
    `select count(*)::int as n from actions_log a join decisions d on d.id = a.decision_id
     where d.mail_account_id = $1 and a.auto_mode and a.queued_at > now() - interval '24 hours' and a.status not in ('skipped', 'cancelled')`,
    [accountId],
  );
  return row!.n;
}
/** Rules auto mode can work for: they may send, and the AI (or, for leads, an email from anywhere) can set them off. */
export const autoModeRules = (db: Queryable, accountId: string) =>
  db.query<{ id: string; name: string; may_send: boolean }>(
    `select id, name, trust_level = 'auto_all' as may_send from rules where mail_account_id = $1 and enabled and coalesce(trim(instructions), '') <> ''
       and (kind = 'lead_source' or exists (select 1 from jsonb_array_elements(actions) a where a->>'type' in ('reply', 'forward'))) order by position`,
    [accountId],
  );
