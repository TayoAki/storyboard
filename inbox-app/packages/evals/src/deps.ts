import { createHash } from "node:crypto";
import { AssistantError, classify, draftReply, draftRule, expectsReply, extractLead, fillFields, suggestTasks, type AiConfig } from "@app/ai";
import type { Message, ModelUsage, Rule } from "@app/core";
import { judgeDraft } from "./judge";
import { DRAFT_GUIDANCE, rulesFor } from "./ruleset";
import { OWNER_EMAIL, type CallRecord, type EvalDeps, type SuiteName } from "./types";

/** A call that hangs would stop a run for good, so each one is given up after a minute (and then retried). */
const CALL_TIMEOUT_MS = 60_000;
const withTimeout = (inner: typeof fetch): typeof fetch => ((url, init) => inner(url, { ...init, signal: AbortSignal.timeout(CALL_TIMEOUT_MS) })) as typeof fetch;

/** The app's own model steps, unchanged, pointed at one model. Only the draft judge is the harness's own prompt. */
export function createEvalDeps(given: AiConfig): EvalDeps {
  const config = { ...given, fetchImpl: withTimeout(given.fetchImpl ?? fetch) };
  return {
    classify: (message, candidates, fields) => classify(config, message, candidates, fields),
    fillFields: (message, fields) => fillFields(config, message, fields),
    extractLead: (message) => extractLead(config, message),
    expectsReply: (message, owner) => expectsReply(config, message, owner),
    draftRule: (request) => draftRule(config, { model: config.draftModel, request, existingNames: [] }),
    draftReply: (message, guidance, context) => draftReply(config, message, guidance, context),
    judgeDraft: (input) => judgeDraft(config, input),
    suggestTasks: (input) => suggestTasks(config, input),
  };
}

/** True for the error the app raises when a request cannot be turned into a rule. Other errors are failures of the call. */
export const isDraftRefusal = (error: unknown): error is AssistantError => error instanceof AssistantError && error.kind === "cannot_draft";

/**
 * Wrap the steps so every call is timed and its tokens recorded. Each case
 * gets its own meter, so calls made side by side are not mixed up.
 */
export function meter(deps: EvalDeps, now: () => number = () => performance.now()): { deps: EvalDeps; calls: CallRecord[] } {
  const calls: CallRecord[] = [];
  const wrap = <A extends unknown[], R extends { usage?: ModelUsage }>(step: keyof EvalDeps, fn: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
    const started = now();
    try {
      const result = await fn(...args);
      calls.push({ step, ms: Math.round(now() - started), tokensIn: result.usage?.tokensIn ?? 0, tokensOut: result.usage?.tokensOut ?? 0 });
      return result;
    } catch (error) {
      // A refusal to draft is an answer, not a failed call.
      calls.push({ step, ms: Math.round(now() - started), tokensIn: 0, tokensOut: 0, ...(isDraftRefusal(error) ? {} : { failed: true }) });
      throw error;
    }
  };
  return {
    calls,
    deps: {
      classify: wrap("classify", deps.classify),
      fillFields: wrap("fillFields", deps.fillFields),
      extractLead: wrap("extractLead", deps.extractLead),
      expectsReply: wrap("expectsReply", deps.expectsReply),
      draftRule: wrap("draftRule", deps.draftRule),
      draftReply: wrap("draftReply", deps.draftReply),
      judgeDraft: wrap("judgeDraft", deps.judgeDraft),
      suggestTasks: wrap("suggestTasks", deps.suggestTasks),
    },
  };
}

// ---- probing the real prompt code without a network ---------------------------

type Captured = { step: keyof EvalDeps; system: string; user: string; maxTokens: number };

/** Canned answers that satisfy each step's schema, so the real code runs to the end. */
const CANNED: Record<keyof EvalDeps, unknown> = {
  classify: { rule_id: null, confidence: 0, reason: "probe", rules: [] },
  fillFields: { fields: {} },
  extractLead: { email: null, name: null, company: null },
  expectsReply: { expects_reply: false, reason: "probe", urgency: "normal" },
  draftRule: { about_email: false, explanation: "probe" },
  draftReply: { body: "Thank you for your email. I will check this and come back to you." },
  judgeDraft: { answers: [1, 2, 3, 4, 5].map((n) => ({ n, quote: "", true: false })) },
  suggestTasks: { tasks: [] },
};

/**
 * The app's real steps with the network replaced by a recorder: every prompt
 * that would be sent is captured exactly as built, and nothing leaves the
 * machine. Used for the token estimate and the prompt fingerprint.
 */
export function probeDeps(): { deps: EvalDeps; captured: Captured[] } {
  const captured: Captured[] = [];
  const configFor = (step: keyof EvalDeps): AiConfig => ({
    baseUrl: "http://probe.invalid", apiKey: "probe", classifyModel: "probe", draftModel: "probe",
    fetchImpl: (async (_url: unknown, init?: { body?: unknown }) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { messages: { role: string; content: string }[]; max_tokens: number };
      captured.push({ step, system: body.messages.find((m) => m.role === "system")?.content ?? "", user: body.messages.find((m) => m.role === "user")?.content ?? "", maxTokens: body.max_tokens });
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(CANNED[step]) } }], usage: { prompt_tokens: 0, completion_tokens: 0 } }), { status: 200 });
    }) as typeof fetch,
  });
  return {
    captured,
    deps: {
      classify: (message, candidates, fields) => classify(configFor("classify"), message, candidates, fields),
      fillFields: (message, fields) => fillFields(configFor("fillFields"), message, fields),
      extractLead: (message) => extractLead(configFor("extractLead"), message),
      expectsReply: (message, owner) => expectsReply(configFor("expectsReply"), message, owner),
      draftRule: (request) => draftRule(configFor("draftRule"), { model: "probe", request, existingNames: [] }),
      draftReply: (message, guidance, context) => draftReply(configFor("draftReply"), message, guidance, context),
      judgeDraft: (input) => judgeDraft(configFor("judgeDraft"), input),
      suggestTasks: (input) => suggestTasks(configFor("suggestTasks"), input),
    },
  };
}

const PROBE_MESSAGE: Message = {
  id: "probe", threadId: "probe", from: { name: "Probe Sender", email: "probe@sender.test" }, to: [OWNER_EMAIL], subject: "Probe subject",
  bodyText: "Probe body, line one.\nProbe body, line two.", receivedAt: new Date(0), isOutbound: false, authPass: true,
};
const PROBE_REQUEST = "Label receipts and archive them.\n\n> From: shop@sender.test\n> Your receipt";

/** The model steps each suite calls. */
const SUITE_STEPS: Record<SuiteName, (keyof EvalDeps)[]> = {
  rules: ["classify", "extractLead"], "rules-ai": ["classify", "extractLead"], several: ["classify", "extractLead"], reply: ["expectsReply"], lead: ["extractLead"],
  authoring: ["draftRule"], drafts: ["draftReply", "judgeDraft"], judge: ["judgeDraft"], fields: ["classify", "fillFields"], tasks: ["suggestTasks"],
};

/**
 * A short hash of the prompts one suite uses, taken by running the real
 * prompt-building code on one fixed input. It changes when a system prompt,
 * the way the email is fenced, the output limit or the rules shown to the
 * classifier change, and not when the dataset or the model does. A change to
 * a prompt the suite does not use leaves it alone.
 */
export async function promptFingerprint(suite: SuiteName, rules?: Rule[]): Promise<{ fingerprint: string; steps: Record<string, string> }> {
  const { deps, captured } = probeDeps();
  const shown = rules ?? rulesFor(suite === "rules-ai" || suite === "several" || suite === "fields" ? suite : "rules");
  const probes: Record<keyof EvalDeps, () => Promise<unknown>> = {
    classify: () => deps.classify(PROBE_MESSAGE, shown.filter((rule) => rule.instructions)),
    fillFields: () => deps.fillFields(PROBE_MESSAGE, [{ key: "f1", kind: "label", instruction: "the company" }, { key: "f2", kind: "category", instruction: "the kind", allowed: ["A", "B"] }]),
    extractLead: () => deps.extractLead(PROBE_MESSAGE),
    expectsReply: () => deps.expectsReply(PROBE_MESSAGE, OWNER_EMAIL),
    draftRule: () => deps.draftRule(PROBE_REQUEST).catch(() => undefined),
    draftReply: () => deps.draftReply(PROBE_MESSAGE, DRAFT_GUIDANCE, "Probe context"),
    judgeDraft: () => deps.judgeDraft({ email: "Probe email", draft: "Probe draft", criteria: ["The draft says something"] }),
    suggestTasks: () => deps.suggestTasks({ message: PROBE_MESSAGE, owner: OWNER_EMAIL, today: "2026-03-12" }),
  };
  for (const step of SUITE_STEPS[suite]) await probes[step]();
  const short = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 12);
  const steps: Record<string, string> = {};
  for (const call of captured) steps[call.step] = short(JSON.stringify([call.system, call.user, call.maxTokens]));
  return { fingerprint: short(JSON.stringify(steps)), steps };
}

/** Rough size of a prompt in tokens. About four characters per token for English; other languages run a little higher. */
export const roughTokens = (text: string): number => Math.ceil(text.length / 3.6);
export const OUTPUT_TOKENS: Record<keyof EvalDeps, number> = { classify: 45, fillFields: 40, extractLead: 35, expectsReply: 45, draftRule: 320, draftReply: 90, judgeDraft: 100, suggestTasks: 60 };

export function estimateFromCaptured(captured: Captured[]): { calls: number; tokensIn: number; tokensOut: number } {
  return {
    calls: captured.length,
    tokensIn: captured.reduce((sum, call) => sum + roughTokens(call.system) + roughTokens(call.user) + 10, 0),
    tokensOut: captured.reduce((sum, call) => sum + OUTPUT_TOKENS[call.step], 0),
  };
}
