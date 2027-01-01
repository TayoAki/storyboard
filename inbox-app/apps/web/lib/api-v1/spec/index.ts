import type { ApiScope } from "@app/db";
import { z } from "zod";
import { rescheduleExample, VALID_RULE_EXAMPLE } from "./examples";
import { API_ERRORS, type ApiErrorCode } from "../errors";
import { activityQuerySchema, insightsQuerySchema, sendersQuerySchema } from "../schemas";
import { many, one, schemaRef, SCHEMAS, type Json } from "./components";
import { GUIDE, LIMITS, OUT_OF_SCOPE, SCOPE_TEXT } from "./facts";

/** The OpenAPI 3.1 document, served at /api/v1/openapi.json and rendered at /developers/docs. test/api-v1-spec.test.ts checks it against the real routes. */

export type Operation = {
  method: "get" | "post" | "put" | "patch" | "delete";
  path: string;
  id: string;
  tag: string;
  summary: string;
  description?: string;
  /** Null: no key needed. */
  scope: ApiScope | null;
  query?: Json[];
  body?: { schema: Json; example: unknown; required: boolean };
  success: { status: number; schema: Json; description: string };
  errors: ApiErrorCode[];
};

const idParam = (what: string): Json => ({ name: "id", in: "path", required: true, description: `The ${what}'s id.`, schema: { type: "string" } });
const PAGING: Json[] = [
  { name: "limit", in: "query", description: "How many to return, 1 to 100. Default 25.", schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } },
  { name: "cursor", in: "query", description: "The nextCursor of the page before.", schema: { type: "string" } },
];

/** Query parameters from the Zod schema the route validates with; the words come from here. */
function queryFrom(schema: z.ZodType, about: Record<string, string>): Json[] {
  const properties = (z.toJSONSchema(schema, { io: "input" }) as { properties: Record<string, Json> }).properties;
  return Object.entries(properties)
    .filter(([name]) => name !== "limit" && name !== "cursor")
    .map(([name, json]) => ({ name, in: "query", description: about[name] ?? "", schema: json }));
}

const AUTH: ApiErrorCode[] = ["missing_credentials", "malformed_credentials", "invalid_key", "key_revoked", "key_expired", "insufficient_scope", "not_permitted", "rate_limited", "internal_error"];
const WRITE: ApiErrorCode[] = ["invalid_json", "unsupported_media_type", "payload_too_large", "validation_failed", "invalid_idempotency_key", "idempotency_key_reused", "idempotency_in_progress"];
const LIST: ApiErrorCode[] = ["validation_failed", "invalid_cursor"];

export const OPERATIONS: Operation[] = [
  { method: "get", path: "/account", id: "getAccount", tag: "Account", scope: "read", summary: "The mailbox this key belongs to", description: "The address, the provider, the settings that are safe to show, and the key itself. Never a token or a model key.", success: { status: 200, schema: one("Account"), description: "The account." }, errors: [] },

  { method: "get", path: "/rules", id: "listRules", tag: "Rules", scope: "read", summary: "List rules", description: "In the order they are checked.", query: PAGING, success: { status: 200, schema: many("Rule"), description: "A page of rules." }, errors: LIST },
  { method: "post", path: "/rules", id: "createRule", tag: "Rules", scope: "rules:write", summary: "Create a rule", description: "The rule goes to the bottom of the list. The body is checked by the same schema as the rule builder.", body: { schema: schemaRef("RuleInput"), example: VALID_RULE_EXAMPLE, required: true }, success: { status: 201, schema: one("Rule"), description: "The new rule." }, errors: ["name_taken"] },
  { method: "get", path: "/rules/{id}", id: "getRule", tag: "Rules", scope: "read", summary: "Get a rule", success: { status: 200, schema: one("Rule"), description: "The rule." }, errors: ["not_found"] },
  { method: "put", path: "/rules/{id}", id: "replaceRule", tag: "Rules", scope: "rules:write", summary: "Replace a rule", description: "Send the whole rule. Its place in the list is kept.", body: { schema: schemaRef("RuleInput"), example: { ...VALID_RULE_EXAMPLE, trustLevel: "suggest" }, required: true }, success: { status: 200, schema: one("Rule"), description: "The rule as saved." }, errors: ["not_found", "name_taken", "managed_rule"] },
  { method: "patch", path: "/rules/{id}", id: "setRuleEnabled", tag: "Rules", scope: "rules:write", summary: "Turn a rule on or off", body: { schema: schemaRef("RuleEnabled"), example: { enabled: false }, required: true }, success: { status: 200, schema: one("Rule"), description: "The rule as saved." }, errors: ["not_found"] },
  { method: "delete", path: "/rules/{id}", id: "deleteRule", tag: "Rules", scope: "rules:write", summary: "Delete a rule", description: "Emails it already handled stay as they are.", success: { status: 200, schema: one("RuleDeleted"), description: "Deleted." }, errors: ["not_found"] },
  { method: "post", path: "/rules/reorder", id: "reorderRules", tag: "Rules", scope: "rules:write", summary: "Reorder rules", description: "Name every rule once, first to last. Refused when the list of rules has changed in the meantime.", body: { schema: schemaRef("RuleOrder"), example: { ids: ["rule_b", "rule_a"] }, required: true }, success: { status: 200, schema: one("RuleOrderResult"), description: "The new order." }, errors: ["stale_rule_list"] },

  { method: "get", path: "/activity", id: "listActivity", tag: "Activity", scope: "read", summary: "List decisions", description: "What the app decided for each email, newest first. Emails that arrive while you page never shift a page.", query: [...queryFrom(activityQuerySchema, {
    status: "The decision's state.", rule: "A rule id: emails that rule matched, alone or with others. Or “none” for emails no rule matched.", source: "How it was decided: a fixed condition (static), a learned pattern, the AI (model), or carried on from an earlier email of the conversation (thread).",
    from: "First day, inclusive (YYYY-MM-DD).", to: "Last day, inclusive (YYYY-MM-DD).", tz: "Time zone for from and to. Default UTC.", undoable: "true: only emails with something that can still be undone.", q: "Part of the sender address or the subject.",
  }), ...PAGING], success: { status: 200, schema: many("Decision"), description: "A page of decisions." }, errors: LIST },
  { method: "get", path: "/activity/{id}", id: "getDecision", tag: "Activity", scope: "read", summary: "Get a decision", description: "With its actions, and who approved, rejected or undid them.", success: { status: 200, schema: one("DecisionDetail"), description: "The decision." }, errors: ["not_found"] },

  { method: "get", path: "/review", id: "listReview", tag: "Review queue", scope: "read", summary: "List waiting actions", description: "Actions that will not run until someone approves them, newest email first.", query: PAGING, success: { status: 200, schema: many("ReviewItem"), description: "A page of waiting actions." }, errors: LIST },
  { method: "post", path: "/review/{id}/approve", id: "approveAction", tag: "Review queue", scope: "review:write", summary: "Approve an action", description: "The worker then runs it. You may replace the subject or body of an email first; the recipient cannot be changed. Approving twice is safe: the second answer says already_approved.", body: { schema: schemaRef("ApproveInput"), example: { edited: { body: "Thanks for getting in touch. We will reply within a day." } }, required: false }, success: { status: 200, schema: one("DecisionOutcome"), description: "Approved." }, errors: ["not_found", "not_waiting", "recipient_not_editable"] },
  { method: "post", path: "/review/{id}/reject", id: "rejectAction", tag: "Review queue", scope: "review:write", summary: "Reject an action", description: "It never runs.", success: { status: 200, schema: one("DecisionOutcome"), description: "Rejected." }, errors: ["not_found", "not_waiting"] },
  { method: "post", path: "/review/bulk", id: "bulkReview", tag: "Review queue", scope: "review:write", summary: "Approve or reject many", description: "Each item succeeds or fails on its own. The answer is 200 with one result per item; ids that are not this account's are reported as not_found.", body: { schema: schemaRef("BulkInput"), example: { items: [{ id: "act_1", decision: "approve" }, { id: "act_2", decision: "reject" }] }, required: true }, success: { status: 200, schema: one("BulkOutcome"), description: "One result per item." }, errors: ["recipient_not_editable"] },
  { method: "post", path: "/actions/{id}/undo", id: "undoAction", tag: "Review queue", scope: "review:write", summary: "Undo an action", description: "For an action that ran and can be reversed (a label, archive, mark as read, star, a draft). A sent email cannot be undone.", success: { status: 202, schema: one("UndoOutcome"), description: "The undo is queued; the worker reverses the action within moments." }, errors: ["not_found", "not_undoable"] },

  { method: "get", path: "/scheduled", id: "listScheduled", tag: "Scheduled actions", scope: "read", summary: "List scheduled actions", description: "Delayed actions waiting for their time, soonest first.", query: PAGING, success: { status: 200, schema: many("ScheduledAction"), description: "A page of scheduled actions." }, errors: LIST },
  { method: "post", path: "/scheduled/{id}/cancel", id: "cancelScheduled", tag: "Scheduled actions", scope: "review:write", summary: "Cancel a scheduled action", description: "It will not run. Cancelling twice is safe: the second answer says already_cancelled.", success: { status: 200, schema: one("CancelOutcome"), description: "Cancelled." }, errors: ["not_found", "not_scheduled"] },
  { method: "post", path: "/scheduled/{id}/reschedule", id: "rescheduleAction", tag: "Scheduled actions", scope: "review:write", summary: "Move a scheduled action", description: "Sets a new time, in the future and at most 90 days ahead. What would cancel it still applies.", body: { schema: schemaRef("RescheduleInput"), example: rescheduleExample(), required: true }, success: { status: 200, schema: one("RescheduleOutcome"), description: "The new time." }, errors: ["not_found", "not_scheduled"] },

  { method: "get", path: "/senders", id: "listSenders", tag: "Senders", scope: "read", summary: "List senders", description: "Who writes to this mailbox, busiest first, with what became of their mail.", query: [...queryFrom(sendersQuerySchema, { status: "Only senders in this state." }), ...PAGING], success: { status: 200, schema: many("Sender"), description: "A page of senders." }, errors: LIST },
  { method: "get", path: "/insights", id: "getInsights", tag: "Insights", scope: "read", summary: "Summary numbers", description: "The figures of the Rule results screen: emails per day, per rule, per action type, lead emails and reliability.", query: queryFrom(insightsQuerySchema, { days: "The period: 7, 30 (default) or 90 days." }), success: { status: 200, schema: one("Insights"), description: "The numbers for the period." }, errors: ["validation_failed"] },

  { method: "get", path: "/openapi.json", id: "getSpec", tag: "Meta", scope: null, summary: "This document", description: "No key needed.", success: { status: 200, schema: { type: "object", additionalProperties: true }, description: "The OpenAPI 3.1 document." }, errors: [] },
];

/** Every error code an operation can answer with, including the ones every request shares. */
export function errorCodesOf(operation: Operation): ApiErrorCode[] {
  if (operation.scope === null) return [];
  const write = operation.method !== "get";
  const lockable: ApiErrorCode[] = operation.scope === "rules:write" && operation.path !== "/rules" ? ["rule_locked"] : [];
  return [...new Set([...operation.errors, ...lockable, ...(write ? WRITE : []), ...AUTH])];
}

function toOpenApiOperation(operation: Operation): Json {
  const byStatus = new Map<number, ApiErrorCode[]>();
  for (const code of errorCodesOf(operation)) byStatus.set(API_ERRORS[code].status, [...(byStatus.get(API_ERRORS[code].status) ?? []), code]);
  const responses: Json = { [operation.success.status]: { description: operation.success.description, content: { "application/json": { schema: operation.success.schema } } } };
  for (const [status, codes] of [...byStatus].sort((a, b) => a[0] - b[0])) {
    responses[status] = { description: codes.map((code) => `\`${code}\`: ${API_ERRORS[code].about}`).join(" "), content: { "application/json": { schema: schemaRef("Error") } } };
  }
  const parameters = [...(operation.path.includes("{id}") ? [idParam(operation.tag === "Rules" ? "rule" : operation.tag === "Activity" ? "decision" : "action")] : []), ...(operation.query ?? [])];
  if (operation.scope && operation.method !== "get") parameters.push({ name: "Idempotency-Key", in: "header", description: "Any unique text. A retry with the same key and the same request takes effect once.", schema: { type: "string", maxLength: 200 } });
  return {
    operationId: operation.id, tags: [operation.tag], summary: operation.summary, ...(operation.description ? { description: operation.description } : {}),
    security: operation.scope ? [{ apiKey: [] }] : [],
    ...(operation.scope ? { "x-required-scope": operation.scope } : {}),
    "x-error-codes": errorCodesOf(operation),
    ...(parameters.length ? { parameters } : {}),
    ...(operation.body ? { requestBody: { required: operation.body.required, content: { "application/json": { schema: operation.body.schema, example: operation.body.example } } } } : {}),
    responses,
  };
}

const list = (lines: string[]) => lines.map((line) => `- ${line}`).join("\n");

export function buildOpenApi(): Json {
  const paths: Record<string, Json> = {};
  for (const operation of OPERATIONS) (paths[operation.path] ??= {})[operation.method] = toOpenApiOperation(operation);
  return {
    openapi: "3.1.0",
    info: {
      title: "Inbox app developer API",
      version: "1.0.0",
      description: [
        "Let your own scripts use your account: read what the app did, manage rules, and act on the review queue, under the same safety rules as the web app.",
        `## Getting started\n${list(GUIDE)}`,
        `## Scopes\n${list(Object.entries(SCOPE_TEXT).map(([scope, text]) => `\`${scope}\`: ${text.about}`))}`,
        `## Limits\n${list(LIMITS.map((limit) => `${limit.name}: ${limit.value}`))}`,
        `## Not part of this API\n${list(OUT_OF_SCOPE.map((item) => `${item.title}. ${item.why}`))}`,
      ].join("\n\n"),
    },
    servers: [{ url: "/api/v1" }],
    tags: [...new Set(OPERATIONS.map((operation) => operation.tag))].map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: { apiKey: { type: "http", scheme: "bearer", description: "A key from the developers screen." } },
      schemas: SCHEMAS,
    },
    "x-error-codes": Object.fromEntries(Object.entries(API_ERRORS).map(([code, entry]) => [code, { status: entry.status, description: entry.about }])),
  };
}
