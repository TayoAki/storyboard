import type { AccountSettings, ActivityRow, ApiKey, DecisionDetail, MailAccount, ReviewPageItem, ScheduledAction, Sender } from "@app/db";
import type { FilledField, Rule } from "@app/core";

/**
 * The shapes the API answers with, written out field by field so that a new
 * database column never reaches callers by accident. Field names are
 * camelCase throughout; times are ISO 8601 in UTC.
 */

const iso = (value: Date | string | null | undefined): string | null => (value == null ? null : new Date(value).toISOString());

export const toApiRule = (rule: Rule) => ({
  id: rule.id, name: rule.name, enabled: rule.enabled, kind: rule.kind, instructions: rule.instructions ?? null, conditions: rule.conditions,
  matchMode: rule.matchMode, trustLevel: rule.trustLevel, continueMatching: rule.continueMatching ?? false,
  threadScope: rule.threadScope ?? "every", keepConversation: rule.keepConversation ?? false, answerEveryTime: rule.answerEveryTime ?? true, actions: rule.actions, leadSource: rule.leadSource ?? null, position: rule.position,
});

/** Nothing from the provider connection (its id, tokens) and no model keys: those never leave the server. */
export const toApiAccount = (account: MailAccount, settings: AccountSettings, key: ApiKey) => ({
  id: account.id,
  email: account.email,
  provider: account.provider,
  status: account.status,
  settings: {
    displayName: settings.displayName, timezone: settings.timezone, confidenceThreshold: settings.confidenceThreshold,
    classifyModel: settings.classifyModel, draftModel: settings.draftModel, dailyTokenBudget: settings.dailyTokenBudget,
  },
  key: { id: key.id, name: key.name, prefix: key.prefix, scopes: key.scopes, expiresAt: iso(key.expiresAt), rateLimitPerMinute: key.rateLimit },
});

type Match = ActivityRow["matches"][number];
/** Every rule that matched, in rule order. The decision's own ruleId and ruleName are the first. */
const toApiMatch = (match: Match) => ({ ruleId: match.rule_id, ruleName: match.rule_name, source: match.source, reason: match.reason, confidence: match.confidence, origin: match.origin ?? null });

/** What the AI wrote into an action. */
const toApiFilled = (filled: FilledField[] | null | undefined) =>
  (filled ?? []).map((field) => ({ param: field.param, template: field.template, value: field.result, problem: field.problem ?? null, allowed: field.allowed ?? [], newName: field.newName ?? false }));

type RowAction = ActivityRow["actions"][number];
const toListAction = (action: RowAction) => ({
  id: action.id, position: action.position, type: action.type, tier: action.tier, params: action.params ?? {}, status: action.status,
  policyReason: action.policy_reason, error: action.error, undoable: action.undoable,
  ruleId: action.rule_id, ruleName: action.rule_name, runAt: action.run_at, filled: toApiFilled(action.filled),
});

export const toApiDecision = (row: ActivityRow) => ({
  id: row.id, messageId: row.message_id, fromEmail: row.from_email, subject: row.subject, ruleId: row.rule_id, ruleName: row.rule_name,
  source: row.source, reason: row.reason, confidence: row.confidence, status: row.status, createdAt: row.created_at,
  matches: row.matches.map(toApiMatch), actions: row.actions.map(toListAction),
});

export const toApiDecisionDetail = ({ decision: d, matches, held_back: heldBack, received_at, actions, events }: DecisionDetail) => ({
  id: d.id, messageId: d.message_id, threadId: d.thread_id, fromEmail: d.from_email, subject: d.subject, ruleId: d.rule_id, ruleName: d.rule_name,
  ruleExists: d.rule_exists, source: d.source, reason: d.reason, confidence: d.confidence, model: d.model, tokensIn: d.tokens_in, tokensOut: d.tokens_out,
  status: d.status, createdAt: d.created_at, receivedAt: received_at,
  matches: matches.map(toApiMatch), heldBack,
  actions: actions.map((a) => ({
    id: a.id, position: a.position, type: a.type, tier: a.tier, params: a.params ?? {}, status: a.status, policyReason: a.policy_reason,
    asked: a.asked, askReason: a.ask_reason, error: a.error,
    undoable: a.status === "applied" && a.has_inverse && a.undone_at == null,
    ruleId: a.rule_id, ruleName: a.rule_name, runAt: a.run_at, filled: toApiFilled(a.filled), appliedAt: a.applied_at, undoneAt: a.undone_at,
  })),
  // What people (and keys) did to the actions. `apiKeyId` is set when it was done through this API.
  events: events.map((e) => ({
    id: e.id, actionId: e.action_id, kind: e.kind, actor: e.actor, createdAt: e.created_at,
    apiKeyId: typeof e.detail?.apiKeyId === "string" ? e.detail.apiKeyId : null,
    edited: Array.isArray(e.detail?.edited) ? (e.detail.edited as string[]) : [],
  })),
});

export const toApiReviewItem = (item: ReviewPageItem) => ({
  id: item.id, decisionId: item.decision_id, position: item.position, type: item.type, tier: item.tier, params: item.params ?? {},
  askReason: item.policy_reason, subject: item.subject, fromEmail: item.from_email, ruleId: item.rule_id, ruleName: item.rule_name,
  source: item.source, confidence: item.confidence, reason: item.reason, createdAt: item.created_at,
  origin: item.origin, filled: toApiFilled(item.filled),
});

export const toApiScheduled = (item: ScheduledAction) => ({
  id: item.id, decisionId: item.decisionId, type: item.type, tier: item.tier, params: item.params, runAt: item.runAt, delayMinutes: item.delayMinutes, cancelIf: item.cancelIf,
  ruleId: item.ruleId, ruleName: item.ruleName, fromEmail: item.fromEmail, subject: item.subject, receivedAt: item.receivedAt,
});

export const toApiSender = (sender: Sender) => ({
  id: sender.id, email: sender.email, name: sender.name, domain: sender.domain, firstSeenAt: iso(sender.firstSeenAt)!, lastSeenAt: iso(sender.lastSeenAt)!,
  total: sender.total, recent: sender.recent, matched: sender.matched, archived: sender.archived, neededApproval: sender.neededApproval,
  unsubscribeUrl: sender.unsubscribeUrl, unsubscribeHost: sender.unsubscribeHost, status: sender.status, blocked: sender.blocked,
});
