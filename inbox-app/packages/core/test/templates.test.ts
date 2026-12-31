import { describe, expect, it } from "vitest";
import { buildTemplateRule, evaluateRule, RULE_TEMPLATES, templateNeedsInput, TIER, type RuleTemplate, type TemplateRule } from "../src";
import { msg, rule as makeRule } from "./helpers";

/**
 * The checks POST /api/rules applies (apps/web/lib/rule-schema.ts), restated
 * here because core may not import from the web app. Returns the problems found.
 */
function ruleProblems(rule: TemplateRule): string[] {
  const problems: string[] = [];
  const allowedActions = ["label", "archive", "mark_read", "star", "draft_reply", "reply", "forward"];
  if (!rule.name.trim() || rule.name.trim().length > 80) problems.push("name must be 1 to 80 characters");
  if (!["standard", "lead_source"].includes(rule.kind)) problems.push("unknown kind");
  if (!["all", "any"].includes(rule.matchMode)) problems.push("unknown match mode");
  if (!["suggest", "auto_reversible", "auto_all"].includes(rule.trustLevel)) problems.push("unknown trust level");
  if ((rule.instructions ?? "").length > 2000) problems.push("instructions too long");
  for (const [key, value] of Object.entries(rule.conditions)) {
    if (!["from", "to", "subject", "body", "calendar"].includes(key)) problems.push(`unknown condition ${key}`);
    if (typeof value !== "string" || value.length > (["subject", "body"].includes(key) ? 2000 : 500)) problems.push(`condition ${key} must be text of at most 500 (subject and text: 2,000) characters`);
  }
  if (rule.actions.length > 10) problems.push("too many actions");
  for (const action of rule.actions) {
    if (!allowedActions.includes(action.type)) problems.push(`action ${action.type} is not accepted by the API`);
    for (const value of Object.values(action.params ?? {})) if (typeof value !== "string" || value.length > 5000) problems.push("action params must be short text");
    if (action.type === "label" && !action.params?.label) problems.push("a label action needs a label name");
    if (action.type === "forward" && !/^\S+@\S+\.\S+$/.test(action.params?.to ?? "")) problems.push("a forward action needs a recipient");
    if (action.type === "reply" && !action.params?.body) problems.push("a reply action needs fixed text");
  }
  if (rule.kind === "lead_source") {
    const lead = rule.leadSource;
    if (!lead) problems.push("a lead rule needs trusted senders and a template");
    else {
      if (lead.trustedSenders.length < 1 || lead.trustedSenders.length > 20) problems.push("1 to 20 trusted senders");
      if (lead.trustedSenders.some((s) => s.trim().length < 3 || s.length > 200)) problems.push("bad trusted sender");
      if (!lead.template.subject.trim() || lead.template.subject.length > 200) problems.push("bad template subject");
      if (!lead.template.body.trim() || lead.template.body.length > 5000) problems.push("bad template body");
      if (!Number.isInteger(lead.dailyCap) || lead.dailyCap < 1 || lead.dailyCap > 200) problems.push("bad daily cap");
    }
  } else {
    if (rule.actions.length === 0) problems.push("add at least one action");
    const hasCondition = Object.values(rule.conditions).some((value) => value?.trim());
    if (!hasCondition && !rule.instructions) problems.push("add a condition or instructions");
  }
  return problems;
}

const LEAD_VALUES = { trustedSenders: "notifications@forms.example", templateSubject: "Thanks, {{first_name}}", templateBody: "Hi {{first_name}}, thanks for getting in touch.", dailyCap: "20" };
const valuesFor = (template: RuleTemplate) => (template.rule.kind === "lead_source" ? LEAD_VALUES : {});

function built(template: RuleTemplate): TemplateRule {
  const result = buildTemplateRule(template, valuesFor(template));
  if (!result.ok) throw new Error(`${template.id}: ${JSON.stringify(result.errors)}`);
  return result.rule;
}

const exampleMessage = (template: RuleTemplate) =>
  msg({ from: { email: template.example.from, name: template.example.fromName }, subject: template.example.subject, bodyText: template.example.body });

describe("rule templates", () => {
  it("offers at least 12 templates with unique ids and names", () => {
    expect(RULE_TEMPLATES.length).toBeGreaterThanOrEqual(12);
    expect(new Set(RULE_TEMPLATES.map((t) => t.id)).size).toBe(RULE_TEMPLATES.length);
    expect(new Set(RULE_TEMPLATES.map((t) => t.name)).size).toBe(RULE_TEMPLATES.length);
  });

  it.each(RULE_TEMPLATES.map((t) => [t.id, t] as const))("%s builds a rule the rules API accepts", (_id, template) => {
    expect(template.name).toBe(template.rule.name);
    expect(template.description.length).toBeGreaterThan(20);
    expect(template.does.length).toBeGreaterThan(0);
    expect(ruleProblems(built(template))).toEqual([]);
  });

  it.each(RULE_TEMPLATES.map((t) => [t.id, t] as const))("%s catches its own example the way it says it does", (_id, template) => {
    const rule = makeRule({ ...built(template), id: template.id });
    const verdict = evaluateRule(rule, exampleMessage(template));
    expect(verdict).toBe(template.decidedBy === "fixed" ? "match" : "needs_ai");
    expect(template.decidedBy === "ai").toBe(Boolean(template.rule.instructions));
  });

  it("no fixed template catches another template's example before that template does", () => {
    const rules = RULE_TEMPLATES.filter((t) => t.decidedBy === "fixed").map((t) => makeRule({ ...built(t), id: t.id }));
    for (const template of RULE_TEMPLATES.filter((t) => t.decidedBy === "fixed")) {
      const first = rules.find((rule) => evaluateRule(rule, exampleMessage(template)) === "match");
      expect(first?.id, `example of ${template.id}`).toBe(template.id);
    }
  });

  it("only the lead-source template can send mail by itself, and it ships without a sender or text", () => {
    for (const template of RULE_TEMPLATES) {
      const outbound = template.rule.actions.filter((action) => TIER[action.type] === 2);
      if (template.rule.kind === "lead_source") continue;
      expect(outbound, template.id).toEqual([]);
      expect(template.rule.trustLevel, template.id).not.toBe("auto_all");
    }
    const lead = RULE_TEMPLATES.filter((t) => t.rule.kind === "lead_source");
    expect(lead).toHaveLength(1);
    expect(lead[0]!.rule.leadSource).toBeNull();
    expect(lead[0]!.rule.instructions ?? null).toBeNull(); // only the trusted sender triggers it, never the AI
    expect(templateNeedsInput(lead[0]!)).toBe(true);
    for (const key of ["trustedSenders", "templateSubject", "templateBody"]) {
      expect(lead[0]!.fields!.find((field) => field.key === key)!.defaultValue).toBeUndefined();
    }
  });

  it("refuses to build the lead-source rule until the user supplies their own sender and text", () => {
    const lead = RULE_TEMPLATES.find((t) => t.rule.kind === "lead_source")!;
    const empty = buildTemplateRule(lead, {});
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(Object.keys(empty.errors).sort()).toEqual(["templateBody", "templateSubject", "trustedSenders"]);

    const domain = buildTemplateRule(lead, { ...LEAD_VALUES, trustedSenders: "@forms.example" });
    expect(domain.ok).toBe(false);
    const badCap = buildTemplateRule(lead, { ...LEAD_VALUES, dailyCap: "0" });
    expect(badCap.ok).toBe(false);

    const ok = buildTemplateRule(lead, { ...LEAD_VALUES, trustedSenders: " Notifications@Forms.Example " });
    expect(ok.ok && ok.rule.leadSource).toEqual({ trustedSenders: ["notifications@forms.example"], template: { subject: LEAD_VALUES.templateSubject, body: LEAD_VALUES.templateBody }, dailyCap: 20 });
  });

  it("uses the user's sender list for sender-based templates and rejects a bad one", () => {
    const team = RULE_TEMPLATES.find((t) => t.id === "team-notifications")!;
    const custom = buildTemplateRule(team, { from: "alerts@ci.example, @linear.app, alerts@ci.example" });
    expect(custom.ok && custom.rule.conditions.from).toBe("alerts@ci.example, @linear.app");
    expect(buildTemplateRule(team, { from: "" }).ok).toBe(false);
    expect(buildTemplateRule(team, { from: "not an address" }).ok).toBe(false);
    // Building never changes the shared template data.
    expect(team.rule.conditions.from).toBeUndefined();
  });
});
