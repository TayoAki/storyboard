import { describe, expect, it } from "vitest";
import {
  checkCategoryName, coldAccuracy, coldExclusion, isPublicMailDomain, listsCategory, mayReplace, planMessage, replaceCategory, sharedCompanyDomain,
  type ColdFacts, type Message, type PlannerDeps, type Rule, type RuleCheck,
} from "../src/index";

const message = (over: Partial<Message> = {}): Message => ({
  id: "m1", threadId: "t1", from: { email: "sam@pitchly.test" }, to: ["me@mycompany.com"], subject: "Quick question", bodyText: "Hi", receivedAt: new Date(), isOutbound: false, authPass: true, ...over,
});
const facts: ColdFacts = { ownerEmail: "me@mycompany.com", allowed: false, kept: false, category: null, writtenTo: null, automatedAddress: false };

describe("category names in rules", () => {
  it("lets the user beat rules and rules beat the AI", () => {
    expect(mayReplace("user", "rule")).toBe(false);
    expect(mayReplace("user", "ai")).toBe(false);
    expect(mayReplace("rule", "ai")).toBe(false);
    expect(mayReplace("ai", "rule")).toBe(true);
    expect(mayReplace("rule", "user")).toBe(true);
    expect(mayReplace("user", "user")).toBe(true);
    expect(mayReplace(null, "ai")).toBe(true);
  });

  it("replaces one name in a list, whole names only, without repeats", () => {
    expect(replaceCategory("Team, customers| Old customers", "Customers", "Clients")).toBe("Team, Clients, Old customers");
    expect(replaceCategory("A, B", "a", "B")).toBe("B");
    expect(listsCategory("Old customers", "customers")).toBe(false);
  });

  it("refuses names a condition could not hold", () => {
    expect(checkCategoryName("  Big   deals ")).toEqual({ ok: true, name: "Big deals" });
    for (const bad of ["", "a, b", "a|b", "x".repeat(41)]) expect(checkCategoryName(bad).ok).toBe(false);
  });
});

describe("what can never be cold", () => {
  const code = (over: Partial<ColdFacts>, mail: Partial<Message> = {}) => coldExclusion(message(mail), { ...facts, ...over })?.code;

  it("leaves only strangers open", () => {
    expect(code({})).toBeUndefined();
    expect(code({ allowed: true })).toBe("allowed");
    expect(code({ kept: true })).toBe("kept");
    expect(code({ category: "Suppliers" })).toBe("category");
    expect(code({ writtenTo: "sam@pitchly.test" })).toBe("written");
    expect(coldExclusion(message(), { ...facts, writtenTo: "ann@pitchly.test" })?.reason).toContain("same company");
    expect(code({ automatedAddress: true })).toBe("automatic");
    expect(code({}, { headers: { listId: "<news.pitchly.test>" } })).toBe("list");
    expect(code({}, { headers: { autoSubmitted: "auto-replied" } })).toBe("automatic");
    expect(code({}, { from: { email: "new.hire@mycompany.com" } })).toBe("colleague");
  });

  it("does not treat a public mail service as a company", () => {
    expect(isPublicMailDomain("Gmail.com")).toBe(true);
    expect(isPublicMailDomain("yahoo.co.uk")).toBe(true);
    expect(isPublicMailDomain("yahoo-partners.com")).toBe(false);
    expect(sharedCompanyDomain("a@gmail.com", "b@gmail.com")).toBeNull();
    expect(sharedCompanyDomain("a@acme.test", "b@acme.test")).toBe("acme.test");
    expect(sharedCompanyDomain("a@acme.test", "b@mail.acme.test")).toBeNull();
  });

  it("counts accuracy from corrections only", () => {
    expect(coldAccuracy({ cold: 0, notCold: 0, wronglyCold: 0, missed: 0 })).toBeNull();
    expect(coldAccuracy({ cold: 6, notCold: 4, wronglyCold: 1, missed: 1 })).toEqual({ share: 0.8, right: 8, total: 10 });
  });
});

describe("a rule with its own check", () => {
  const rule = (id: string, position: number, over: Partial<Rule> = {}): Rule => ({
    id, name: id, enabled: true, kind: "standard", instructions: null, conditions: {}, matchMode: "all", trustLevel: "auto_reversible", actions: [{ type: "label", params: { label: id } }], position, ...over,
  });
  const ai = (id: string, position: number, over: Partial<Rule> = {}) => rule(id, position, { instructions: "something", ...over });
  const usage = { model: "m", tokensIn: 10, tokensOut: 2 };
  function setup(outcome: RuleCheck["outcome"], pick: string | null = null, extra: Partial<PlannerDeps> = {}) {
    const calls: string[] = [];
    const deps = {
      classify: async (_m: Message, candidates: Rule[]) => (calls.push(`classify:${candidates.map((c) => c.id)}`), { ruleId: pick, confidence: 0.9, reason: "model", usage }),
      extractLead: async () => ({ lead: null }), draftReply: async () => ({ body: "x" }), ...extra,
    } as PlannerDeps;
    const mail = message({ ruleChecks: { cold: async () => (calls.push("check"), { outcome, source: "model", reason: "cold", confidence: 0.8, usage }) } });
    return { calls, plan: (rules: Rule[]) => planMessage(mail, rules, [], deps) };
  }

  it("runs only when the search reaches it, and never joins the shared question", async () => {
    const above = setup("match");
    const first = await above.plan([rule("fixed", 0, { conditions: { subject: "question" } }), ai("cold", 1)]);
    expect(first).toMatchObject({ matched: true, rule: { id: "fixed" } });
    expect(above.calls).toEqual([]);

    const no = setup("no", "other");
    expect(await no.plan([ai("cold", 0), ai("other", 1)])).toMatchObject({ matched: true, rule: { id: "other" }, usage: { tokensIn: 20 } });
    expect(no.calls).toEqual(["check", "classify:other"]);
  });

  it("stops the rules below it when it matches", async () => {
    const { plan, calls } = setup("match");
    expect(await plan([ai("cold", 0), rule("fixed", 1, { conditions: { subject: "question" } }), ai("other", 2)])).toMatchObject({ matched: true, rule: { id: "cold" }, source: "model", confidence: 0.8, usage: { tokensIn: 10 } });
    expect(calls).toEqual(["check"]);
  });

  it("gives way to an AI rule above it that applies", async () => {
    const wins = setup("match", "other");
    const plan = await wins.plan([ai("other", 0), ai("cold", 1)]);
    expect(plan.matched && plan.matches!.map((match) => match.rule.id)).toEqual(["other"]);
    const loses = setup("match", null);
    const second = await loses.plan([ai("other", 0), ai("cold", 1)]);
    expect(second.matched && second.matches!.map((match) => match.rule.id)).toEqual(["cold"]);
    const both = setup("match", "other");
    const third = await both.plan([ai("other", 0, { continueMatching: true }), ai("cold", 1)]);
    expect(third.matched && third.matches!.map((match) => match.rule.id)).toEqual(["other", "cold"]);
  });

  it("still applies when the lead rule that went first finds no lead", async () => {
    const lead = ai("leads", 0, { kind: "lead_source", leadSource: { trustedSenders: ["form@x.test"], template: { subject: "s", body: "b" }, dailyCap: 5 } });
    const plan = await setup("match", "leads").plan([lead, ai("cold", 1)]);
    expect(plan.matched && plan.matches!.map((match) => match.rule.id)).toEqual(["cold"]);
    expect(plan.matched && plan.actions.map((action) => action.ruleId)).toEqual(["cold"]);
  });

  it("obeys the rule's own conditions, exclusions and learned patterns first", async () => {
    const { plan, calls } = setup("match");
    expect((await plan([ai("cold", 0, { conditions: { notFrom: "@pitchly.test" } })])).matched).toBe(false);
    expect((await plan([ai("cold", 0, { conditions: { subject: "invoice" } })])).matched).toBe(false);
    expect((await plan([ai("cold", 0, { enabled: false })])).matched).toBe(false);
    expect(calls).toEqual([]);
  });

  it("falls back to the shared question when it may not decide, which refuses when the budget is used", async () => {
    const stop = async (): Promise<never> => { throw new Error("budget"); };
    const { plan } = setup("undecided", null, { modelOff: true, classify: stop });
    await expect(plan([ai("cold", 0)])).rejects.toThrow("budget");
    expect(await plan([ai("cold", 0), rule("fixed", 1, { conditions: { subject: "question" } })])).toMatchObject({ matched: true, rule: { id: "fixed" } });
  });
});
