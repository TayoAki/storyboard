import type { Message, PlannerDeps, Rule } from "../src";

export function msg(overrides: Partial<Message> = {}): Message {
  return {
    id: "m1",
    threadId: "t1",
    from: { name: "Sender", email: "sender@example.com" },
    to: ["me@mycompany.com"],
    subject: "Hello",
    bodyText: "Hi there",
    receivedAt: new Date("2026-12-31T10:00:00Z"),
    isOutbound: false,
    authPass: true,
    ...overrides,
  };
}

export function rule(overrides: Partial<Rule> = {}): Rule {
  return {
    id: "r1",
    name: "Rule",
    enabled: true,
    kind: "standard",
    instructions: null,
    conditions: {},
    matchMode: "all",
    trustLevel: "auto_reversible",
    actions: [{ type: "label", params: { label: "Test" } }],
    leadSource: null,
    position: 0,
    ...overrides,
  };
}

/** Planner deps that fail the test if a model step is called unexpectedly. */
export function deps(overrides: Partial<PlannerDeps> = {}): PlannerDeps & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    classify: async (...args) => {
      calls.push("classify");
      if (overrides.classify) return overrides.classify(...args);
      throw new Error("classify should not be called");
    },
    extractLead: async (...args) => {
      calls.push("extractLead");
      if (overrides.extractLead) return overrides.extractLead(...args);
      throw new Error("extractLead should not be called");
    },
    draftReply: async (...args) => {
      calls.push("draftReply");
      if (overrides.draftReply) return overrides.draftReply(...args);
      throw new Error("draftReply should not be called");
    },
  };
}

export const leadRule = (overrides: Partial<Rule> = {}) =>
  rule({
    id: "lead",
    name: "Website leads",
    kind: "lead_source",
    trustLevel: "auto_all",
    actions: [{ type: "label", params: { label: "Lead" } }],
    leadSource: {
      trustedSenders: ["notifications@forms.example"],
      template: { subject: "Thanks, {{first_name}}", body: "Hi {{first_name}}, thanks for reaching out about {{company}}." },
      dailyCap: 20,
    },
    ...overrides,
  });

export const leadEmail = (overrides: Partial<Message> = {}) =>
  msg({
    from: { email: "notifications@forms.example" },
    subject: "New form submission",
    bodyText: "New lead\nName: Dana Reyes\nEmail: dana@acme.test\nCompany: Acme\nMessage: Please call me",
    ...overrides,
  });
