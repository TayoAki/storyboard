import { z } from "zod";
import { ruleSchema } from "@/lib/rule-schema";
import { approveSchema, bulkSchema, enabledSchema, reorderSchema, rescheduleSchema } from "../schemas";

/** JSON Schema for everything the API sends and accepts. Request shapes are generated from the Zod schemas the routes validate with. */

export type Json = Record<string, unknown>;

const str: Json = { type: "string" };
const nstr: Json = { type: ["string", "null"] };
const int: Json = { type: "integer" };
const num: Json = { type: "number" };
const nnum: Json = { type: ["number", "null"] };
const bool: Json = { type: "boolean" };
const time: Json = { type: "string", format: "date-time" };
const ntime: Json = { type: ["string", "null"], format: "date-time" };
const ref = (name: string): Json => ({ $ref: `#/components/schemas/${name}` });
const arr = (items: Json): Json => ({ type: "array", items });
/** An object whose every listed field is always present, and nothing else. */
const obj = (properties: Record<string, Json>, description?: string): Json => ({
  type: "object", ...(description ? { description } : {}), properties, required: Object.keys(properties), additionalProperties: false,
});
const free = (description: string): Json => ({ type: "object", description, additionalProperties: true });

const fromZod = (schema: z.ZodType, description?: string): Json => {
  const { $schema: _draft, ...rest } = z.toJSONSchema(schema, { io: "input" }) as Json;
  return description ? { description, ...rest } : rest;
};

const params = free("The action's settings, by name: `label` for a label; `to`, `subject`, `body` for an email. Values are text.");
const actionCommon = { id: str, position: int, type: str, tier: { ...int, description: "1: reversible. 2 and above: sends email, cannot be undone." }, params, status: str, policyReason: str };
const actionRule = {
  ruleId: { ...nstr, description: "The rule that asked for this action. Null when it has been deleted." }, ruleName: nstr,
  runAt: { ...ntime, description: "When a delayed action is due, or was. Null for one that runs at once." },
};
const SOURCES = "static, pattern, model, or thread (the rule already handled this conversation).";
const filled: Json = {
  ...arr(obj({ param: str, template: { ...str, description: "The rule's text with its {{…}} part." }, value: { ...nstr, description: "The text as filled in. Null when it could not be." }, problem: nstr, allowed: arr(str), newName: { ...bool, description: "The AI brought this label or folder name into the mailbox." } })),
  description: "The fields of this action that the AI wrote. Empty when it wrote none.",
};
const matches: Json = {
  ...arr(obj({ ruleId: nstr, ruleName: str, source: { ...str, description: SOURCES }, reason: str, confidence: nnum, origin: { ...nstr, description: "For source thread: how the rule was first chosen in this conversation (static, pattern or model)." } })),
  description: "Every rule that matched the email, in rule order. ruleId and ruleName above are the first of them.",
};

const data = (schema: Json): Json => obj({ data: schema });
const list = (item: Json): Json => obj({ data: arr(item), nextCursor: { ...nstr, description: "Pass as `cursor` for the next page. Null on the last page." }, hasMore: bool });

export const SCHEMAS: Record<string, Json> = {
  Error: obj({
    error: {
      type: "object",
      properties: {
        code: { ...str, description: "Stable, for programs. See the list of error codes." },
        message: { ...str, description: "For people. May change." },
        requestId: { ...str, description: "Also sent as the X-Request-Id header." },
        issues: arr(obj({ path: str, message: str })),
      },
      required: ["code", "message", "requestId"],
      additionalProperties: false,
    },
  }),

  RuleInput: fromZod(ruleSchema, "A rule as the rule builder saves it. Checked by the same schema as the web app, including: a rule needs a condition or instructions and at least one action; `forward` takes one fixed address. A label, folder, category, forward note or draft guidance may hold a `{{…}}` part that the AI fills in per email; a recipient, channel or reply text may not. A lead rule needs trusted senders, a template and a daily cap."),
  Rule: obj({
    id: str, name: str, enabled: bool, kind: { type: "string", enum: ["standard", "lead_source"] }, instructions: nstr,
    conditions: { type: "object", additionalProperties: str },
    matchMode: { type: "string", enum: ["all", "any"] },
    trustLevel: { type: "string", enum: ["suggest", "auto_reversible", "auto_all"] },
    continueMatching: { ...bool, description: "After this rule matches, rules below it are checked too." },
    threadScope: { type: "string", enum: ["every", "first", "until_replied"], description: "Which emails of a conversation it looks at. until_replied: until you have written in it." },
    keepConversation: { ...bool, description: "Later emails of a conversation it handled stay with it without asking the AI again." },
    answerEveryTime: { ...bool, description: "False: at most one reply or draft from this rule per conversation." },
    actions: arr({ type: "object", properties: {
      type: str, params: { type: "object", additionalProperties: str },
      allowed: { ...arr(str), description: "The only values the AI may use in a {{…}} part." }, delayMinutes: { ...int, description: "Wait this long before running." }, cancelIf: { ...arr(str), description: "Cancel a delayed action if one is true by then: replied, starred, read." },
    }, required: ["type"], additionalProperties: false }),
    leadSource: { type: ["object", "null"], properties: { trustedSenders: arr(str), template: obj({ subject: str, body: str }), dailyCap: int }, required: ["trustedSenders", "template", "dailyCap"], additionalProperties: false },
    position: int,
  }),
  RuleEnabled: fromZod(enabledSchema),
  RuleOrder: fromZod(reorderSchema, "Every rule id of the account exactly once, first to last."),
  RuleDeleted: obj({ id: str, deleted: bool }),
  RuleOrderResult: obj({ ids: arr(str) }),

  Account: obj({
    id: str, email: str, provider: str, status: str,
    settings: obj({ displayName: nstr, timezone: str, confidenceThreshold: num, classifyModel: nstr, draftModel: nstr, dailyTokenBudget: nnum }),
    key: obj({ id: str, name: str, prefix: str, scopes: arr(str), expiresAt: ntime, rateLimitPerMinute: int }, "The key this request was made with."),
  }),

  Decision: obj({
    id: str, messageId: str, fromEmail: str, subject: str, ruleId: nstr, ruleName: nstr, source: { ...nstr, description: SOURCES },
    reason: str, confidence: nnum, status: str, createdAt: time,
    matches, actions: arr(obj({ ...actionCommon, error: nstr, undoable: bool, ...actionRule, filled })),
  }),
  DecisionDetail: obj({
    id: str, messageId: str, threadId: str, fromEmail: str, subject: str, ruleId: nstr, ruleName: nstr, ruleExists: bool, source: nstr, reason: str,
    confidence: nnum, model: nstr, tokensIn: int, tokensOut: int, status: str, createdAt: time, receivedAt: ntime,
    matches, heldBack: { ...arr(obj({ ruleId: str, ruleName: str, why: { type: "string", enum: ["not_first", "replied", "unknown"] } })), description: "Rules left out because of where the email stands in its conversation." },
    actions: arr(obj({ ...actionCommon, asked: bool, askReason: nstr, error: nstr, undoable: bool, ...actionRule, filled, appliedAt: ntime, undoneAt: ntime })),
    events: arr(obj({ id: str, actionId: nstr, kind: str, actor: nstr, createdAt: time, apiKeyId: { ...nstr, description: "Set when this was done through the API." }, edited: arr(str) })),
  }),

  ReviewItem: obj({
    id: { ...str, description: "The action's id. Use it to approve, reject or undo." }, decisionId: str, position: int, type: str, tier: int, params,
    askReason: { ...str, description: "Why it waits for a person." }, subject: str, fromEmail: str, ruleId: nstr, ruleName: nstr, source: nstr, confidence: nnum, reason: str, createdAt: time,
    origin: { ...nstr, description: "For source thread: how the rule was first chosen in this conversation." }, filled,
  }),
  ApproveInput: fromZod(approveSchema, "Optional new text. `value` replaces what the AI wrote into a label, folder, category or note, within the rule's own limits. There is no field for the recipient: it always stays what policy checked."),
  BulkInput: fromZod(bulkSchema),
  DecisionOutcome: obj({ id: str, outcome: { type: "string", enum: ["approved", "rejected", "needs_second", "already_approved", "already_rejected"], description: "needs_second: this approval is recorded, and one more person has to approve before it runs." } }),
  BulkOutcome: obj({
    done: int, failed: int,
    results: arr(obj({ id: str, ok: bool, outcome: { ...str, description: "approved, rejected, needs_second, already_approved, already_rejected, not_allowed, not_found, not_waiting, invalid_edit or error." }, message: nstr })),
  }),
  UndoOutcome: obj({ id: str, outcome: { type: "string", enum: ["undo_requested"] } }),

  ScheduledAction: obj({
    id: { ...str, description: "The action's id. Use it to cancel or reschedule." }, decisionId: str, type: str, tier: int, params, runAt: { ...time, description: "When it is due." },
    delayMinutes: { ...int, description: "The delay the rule asked for." }, cancelIf: { ...arr(str), description: "It is cancelled instead of run if one is true by then: replied, starred, read." },
    ruleId: nstr, ruleName: nstr, fromEmail: str, subject: str, receivedAt: time,
  }),
  RescheduleInput: fromZod(rescheduleSchema, "A time in the future, at most 90 days ahead."),
  CancelOutcome: obj({ id: str, outcome: { type: "string", enum: ["cancelled", "already_cancelled"] } }),
  RescheduleOutcome: obj({ id: str, outcome: { type: "string", enum: ["rescheduled", "unchanged"] }, runAt: time }),

  Sender: obj({
    id: str, email: str, name: nstr, domain: str, firstSeenAt: time, lastSeenAt: time, total: int, recent: { ...int, description: "Emails in the last 30 days." },
    matched: int, archived: int, neededApproval: int, unsubscribeUrl: nstr, unsubscribeHost: nstr, status: { type: "string", enum: ["new", "kept", "unsubscribed"] }, blocked: bool,
  }),

  Insights: obj({
    period: { type: "integer", enum: [7, 30, 90] }, timezone: str, from: time, to: time,
    days: arr(obj({ day: str, total: int, auto: int, approval: int, noMatch: int, failed: int, other: int, byCondition: int, byPattern: int, byModel: int, byConversation: int, noDecision: int })),
    rules: arr(obj({ key: str, ruleName: str, exists: bool, matches: int, actionsRun: int, neededApproval: int, waiting: int, rejected: int, undone: int, failed: int, undoRate: nnum, rejectRate: nnum })),
    actions: arr(obj({ type: str, run: int, undone: int, neededApproval: int, failed: int })),
    leads: obj({ perDay: arr(obj({ day: str, sent: int })), total: int, caps: arr(obj({ ruleName: str, enabled: bool, dailyCap: int })), capTimezone: str }),
    reliability: obj({
      eventsReceived: int, eventsProcessed: int, eventsNotProcessed: int, eventsUntracked: int,
      messages: obj({ total: int, done: int, waiting: int, dead: int, retried: int, extraAttempts: int }),
      backlog: int, oldestWaitingSince: ntime, deadNow: int,
    }),
  }),
};

export const one = (name: string) => data(ref(name));
export const many = (name: string) => list(ref(name));
export const schemaRef = ref;
