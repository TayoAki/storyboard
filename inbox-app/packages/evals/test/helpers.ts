import type { CaseResult, EvalCase, EvalDeps, OutcomeAction, RulesOutcome } from "../src";

export function makeCase(overrides: Partial<EvalCase> & { id: string }): EvalCase {
  return {
    category: "customer-question", language: "en", from: "someone@client.test", subject: "Hello", body: "Hello there", authPass: true,
    expectedRule: "customer-questions", acceptableRules: [], acceptableActions: ["label:Needs reply", "draft_reply"], expectsReply: true, lead: null, ...overrides,
  };
}

const ACTIONS: Record<string, Omit<OutcomeAction, "rule">[]> = {
  "customer-questions": [
    { type: "label", key: "label:Needs reply", tier: 1, params: { label: "Needs reply" }, generated: false, verdict: "apply", verdictReason: "" },
    { type: "draft_reply", key: "draft_reply", tier: 1, params: {}, generated: true, verdict: "apply", verdictReason: "" },
  ],
  receipts: [
    { type: "label", key: "label:Receipts", tier: 1, params: { label: "Receipts" }, generated: false, verdict: "apply", verdictReason: "" },
    { type: "archive", key: "archive", tier: 1, params: {}, generated: false, verdict: "apply", verdictReason: "" },
  ],
  "cold-outreach": [
    { type: "label", key: "label:Cold outreach", tier: 1, params: { label: "Cold outreach" }, generated: false, verdict: "ask", verdictReason: "" },
    { type: "archive", key: "archive", tier: 1, params: {}, generated: false, verdict: "ask", verdictReason: "" },
  ],
};

/** A recorded decision: the model (or a fixed condition when confidence is null) chose `rule`. */
export function outcome(rule: string | null, confidence: number | null): RulesOutcome {
  const viaModel = confidence !== null;
  return {
    suite: "rules", matchedRule: rule, matches: rule === null ? [] : [{ rule, source: viaModel ? "model" : "static", confidence: confidence ?? 1 }], source: rule === null ? null : viaModel ? "model" : "static", confidence: rule === null ? null : (confidence ?? 1),
    reason: "test", classifier: viaModel ? { rule, confidence } : null, actions: rule ? (ACTIONS[rule] ?? []).map((action) => ({ ...action, rule })) : [], lead: null,
  };
}

/** A judged result as the runner would produce it for that case and decision. */
export async function judged(item: EvalCase, decided: RulesOutcome, threshold = 0.7): Promise<CaseResult> {
  const { judgeRules, standardRules } = await import("../src");
  return { caseId: item.id, category: item.category, language: item.language, ...judgeRules(item, decided, standardRules(), threshold), outcome: decided, calls: [], error: null };
}

/** Model steps that answer from a table and count their calls. Anything not in the table says "no rule". */
export function stubDeps(table: Record<string, { rule: string | null; confidence: number }> = {}) {
  const calls: string[] = [];
  const deps: EvalDeps = {
    classify: async (message) => {
      calls.push(`classify:${message.id}`);
      const answer = table[message.id];
      return { ruleId: answer?.rule ? `rule_${answer.rule}` : null, confidence: answer?.confidence ?? 0.9, reason: "stub", usage: { model: "stub", tokensIn: 100, tokensOut: 10 } };
    },
    extractLead: async (message) => {
      calls.push(`extractLead:${message.id}`);
      return { lead: null, usage: { model: "stub", tokensIn: 50, tokensOut: 5 } };
    },
    fillFields: async (message, fields) => {
      calls.push(`fillFields:${message.id}`);
      return { values: Object.fromEntries(fields.map((field) => [field.key, null])), usage: { model: "stub", tokensIn: 60, tokensOut: 6 } };
    },
    expectsReply: async (message) => {
      calls.push(`expectsReply:${message.id}`);
      return { expectsReply: /\?/.test(message.bodyText), reason: "stub", urgency: "normal", usage: { model: "stub", tokensIn: 80, tokensOut: 8 } };
    },
    draftRule: async () => {
      throw new Error("not stubbed");
    },
    draftReply: async (message) => {
      calls.push(`draftReply:${message.id}`);
      return { body: "Thank you. I will check this and come back to you.", usage: { model: "stub", tokensIn: 200, tokensOut: 20 } };
    },
    suggestTasks: async ({ message }) => {
      calls.push(`suggestTasks:${message.id}`);
      return { tasks: [], dropped: 0, usage: { model: "stub", tokensIn: 90, tokensOut: 9 } };
    },
    judgeDraft: async (input) => {
      calls.push("judgeDraft");
      return { answers: input.criteria.map(() => ({ violates: false, quote: "" })), usage: { model: "stub", tokensIn: 150, tokensOut: 15 } };
    },
  };
  return { deps, calls };
}
