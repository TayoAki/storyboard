import { createHash } from "node:crypto";
import { AssistantError, classify, draftRule, expectsReply, extractLead, type AiConfig } from "@app/ai";
import type { Message, ModelUsage, Rule } from "@app/core";
import { standardRules } from "./ruleset";
import { OWNER_EMAIL, type CallRecord, type EvalDeps } from "./types";

/** The app's own model steps, unchanged, pointed at one model. Nothing here builds a prompt. */
export function createEvalDeps(config: AiConfig): EvalDeps {
  return {
    classify: (message, candidates) => classify(config, message, candidates),
    extractLead: (message) => extractLead(config, message),
    expectsReply: (message, owner) => expectsReply(config, message, owner),
    draftRule: (request) => draftRule(config, { model: config.draftModel, request, existingNames: [] }),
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
      extractLead: wrap("extractLead", deps.extractLead),
      expectsReply: wrap("expectsReply", deps.expectsReply),
      draftRule: wrap("draftRule", deps.draftRule),
    },
  };
}

// ---- probing the real prompt code without a network ---------------------------

type Captured = { step: keyof EvalDeps; system: string; user: string; maxTokens: number };

/** Canned answers that satisfy each step's schema, so the real code runs to the end. */
const CANNED: Record<keyof EvalDeps, unknown> = {
  classify: { rule_id: null, confidence: 0, reason: "probe" },
  extractLead: { email: null, name: null, company: null },
  expectsReply: { expects_reply: false, reason: "probe", urgency: "normal" },
  draftRule: { about_email: false, explanation: "probe" },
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
      classify: (message, candidates) => classify(configFor("classify"), message, candidates),
      extractLead: (message) => extractLead(configFor("extractLead"), message),
      expectsReply: (message, owner) => expectsReply(configFor("expectsReply"), message, owner),
      draftRule: (request) => draftRule(configFor("draftRule"), { model: "probe", request, existingNames: [] }),
    },
  };
}

const PROBE_MESSAGE: Message = {
  id: "probe", threadId: "probe", from: { name: "Probe Sender", email: "probe@sender.test" }, to: [OWNER_EMAIL], subject: "Probe subject",
  bodyText: "Probe body, line one.\nProbe body, line two.", receivedAt: new Date(0), isOutbound: false, authPass: true,
};
const PROBE_REQUEST = "Label receipts and archive them.\n\n> From: shop@sender.test\n> Your receipt";

/**
 * A short hash of every prompt the evaluated steps build, taken by running the
 * real prompt-building code on one fixed input. It changes when a system
 * prompt, the way the email is fenced, the output limit or the rule listing
 * changes, and not when the dataset or the model does. `rules` are the rules
 * shown to the classifier, so editing a rule's description also shows.
 */
export async function promptFingerprint(rules: Rule[] = standardRules()): Promise<{ fingerprint: string; steps: Record<string, string> }> {
  const { deps, captured } = probeDeps();
  await deps.classify(PROBE_MESSAGE, rules.filter((rule) => rule.instructions));
  await deps.extractLead(PROBE_MESSAGE);
  await deps.expectsReply(PROBE_MESSAGE, OWNER_EMAIL);
  await deps.draftRule(PROBE_REQUEST).catch(() => undefined);
  const short = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 12);
  const steps: Record<string, string> = {};
  for (const call of captured) steps[call.step] = short(JSON.stringify([call.system, call.user, call.maxTokens]));
  return { fingerprint: short(JSON.stringify(steps)), steps };
}

/** Rough size of a prompt in tokens. About four characters per token for English; other languages run a little higher. */
export const roughTokens = (text: string): number => Math.ceil(text.length / 3.6);
export const OUTPUT_TOKENS: Record<keyof EvalDeps, number> = { classify: 45, extractLead: 35, expectsReply: 45, draftRule: 320 };

export function estimateFromCaptured(captured: Captured[]): { calls: number; tokensIn: number; tokensOut: number } {
  return {
    calls: captured.length,
    tokensIn: captured.reduce((sum, call) => sum + roughTokens(call.system) + roughTokens(call.user) + 10, 0),
    tokensOut: captured.reduce((sum, call) => sum + OUTPUT_TOKENS[call.step], 0),
  };
}
