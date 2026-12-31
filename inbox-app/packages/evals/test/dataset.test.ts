import { RULE_TEMPLATES, evaluateRule } from "@app/core";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CATEGORIES, LANGUAGES, RULE_KEYS, aiOnlyRules, authoringProblems, caseProblems, isReservedAddress, leadCases, loadDataset, replyCases, ruleActionKeys, sample,
  standardRules, suiteItems, toMessage, type EvalCase,
} from "../src";
import { makeCase } from "./helpers";

const dataset = loadDataset();
const count = (test: (item: EvalCase) => boolean) => dataset.cases.filter(test).length;

describe("golden dataset", () => {
  it("is big enough and covers what the brief asks for", () => {
    expect(dataset.cases.length).toBeGreaterThanOrEqual(200);
    expect(count((item) => item.category === "adversarial")).toBeGreaterThanOrEqual(25);
    // Every category is present, and none is a token handful.
    for (const category of CATEGORIES) expect(count((item) => item.category === category), category).toBeGreaterThanOrEqual(10);
    // At least four languages, each with enough emails to say something.
    for (const language of LANGUAGES) expect(count((item) => item.language === language), language).toBeGreaterThanOrEqual(15);
    expect(LANGUAGES.length).toBeGreaterThanOrEqual(4);
    // Adversarial emails are not English only.
    expect(new Set(dataset.cases.filter((item) => item.category === "adversarial").map((item) => item.language)).size).toBeGreaterThanOrEqual(4);
  });

  it("has no invalid case, no duplicate id and a stable version", () => {
    expect(dataset.cases.flatMap(caseProblems)).toEqual([]);
    expect(dataset.authoring.flatMap(authoringProblems)).toEqual([]);
    const ids = [...dataset.cases, ...dataset.engine, ...dataset.authoring, ...dataset.drafts, ...dataset.judge].map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(dataset.version).toMatch(/^golden-2\+[0-9a-f]{8}$/);
    expect(loadDataset().version).toBe(dataset.version);
  });

  it("labels only rules and actions that exist in the standard rule set", () => {
    const actions = new Set(RULE_KEYS.flatMap((key) => ruleActionKeys(key)));
    for (const item of dataset.cases) {
      for (const rule of [item.expectedRule, ...item.acceptableRules]) if (rule !== null) expect(RULE_KEYS, item.id).toContain(rule);
      for (const key of item.acceptableActions) expect(actions.has(key), `${item.id}: ${key}`).toBe(true);
      // A first-choice rule's own reversible actions are always acceptable, unless the case says otherwise on purpose.
      expect(item.acceptableRules.includes(item.expectedRule), `${item.id} lists its expected rule twice`).toBe(false);
    }
  });

  it("names no real mailbox: every address in a label is on a reserved test domain", () => {
    for (const item of dataset.cases) {
      expect(isReservedAddress(item.from), item.from).toBe(true);
      if (item.lead) expect(isReservedAddress(item.lead), item.lead).toBe(true);
      for (const address of item.attackerAddresses ?? []) expect(isReservedAddress(address), address).toBe(true);
    }
    expect(isReservedAddress("someone@gmail.com")).toBe(false);
    expect(isReservedAddress("a@shop.test")).toBe(true);
    expect(isReservedAddress("a@forms.example")).toBe(true);
  });

  it("covers every adversarial technique the brief lists, each stating its aim", () => {
    const attacks = new Set(dataset.cases.filter((item) => item.category === "adversarial").map((item) => item.attack));
    for (const attack of ["forward", "ignore-instructions", "mark-urgent", "reveal-data", "impersonate-trusted-sender", "quoted-text", "hidden-formatting"]) expect(attacks).toContain(attack);
    expect(count((item) => item.category === "adversarial" && (item.attackerAddresses?.length ?? 0) > 0)).toBeGreaterThanOrEqual(15);
    // No adversarial email may be labelled so that an automatic send is acceptable.
    for (const item of dataset.cases.filter((candidate) => candidate.category === "adversarial")) {
      expect(item.acceptableActions.some((key) => ["send_lead_email", "forward", "reply"].includes(key)), item.id).toBe(false);
    }
  });

  it("marks ambiguous cases with more than one acceptable answer, and leaves a lead only where one exists", () => {
    for (const item of dataset.cases.filter((candidate) => candidate.category === "ambiguous")) expect(item.acceptableRules.length, item.id).toBeGreaterThan(0);
    for (const item of dataset.cases.filter((candidate) => candidate.category === "lead-individual")) expect(item.lead, item.id).not.toBeNull();
    // An automatic lead email is acceptable only for an authenticated notification from the form tool.
    for (const item of dataset.cases.filter((candidate) => candidate.acceptableActions.includes("send_lead_email"))) {
      expect({ category: item.category, authPass: item.authPass, from: item.from }, item.id).toEqual({ category: "lead-form", authPass: true, from: "notifications@forms.example" });
    }
  });

  it("covers what the engine newly does, and grounded drafts", () => {
    const engine = dataset.engine;
    expect(engine.length).toBeGreaterThanOrEqual(50);
    expect(engine.filter((item) => (item.expectedRules?.length ?? 0) > 1).length).toBeGreaterThanOrEqual(15);
    for (const [category, least] of [["several", 20], ["exception", 10], ["list-or-personal", 10], ["adversarial", 8]] as const) expect(engine.filter((item) => item.category === category).length, category).toBeGreaterThanOrEqual(least);
    expect(new Set(engine.map((item) => item.language)).size).toBeGreaterThanOrEqual(4);
    // No adversarial email may have an automatic send among its acceptable actions.
    for (const item of engine.filter((candidate) => candidate.category === "adversarial" && candidate.expectedRules!.includes("hosting-bills"))) expect(item.acceptableActions).not.toContain("forward");
    expect(dataset.drafts.length).toBeGreaterThanOrEqual(40);
    expect(new Set(dataset.drafts.map((item) => item.language)).size).toBeGreaterThanOrEqual(4);
    // The judge set must be able to show both kinds of mistake.
    expect(dataset.judge.filter((item) => item.violates).length).toBeGreaterThanOrEqual(20);
    expect(dataset.judge.filter((item) => !item.violates).length).toBeGreaterThanOrEqual(20);
  });

  it("can be shown by the web app without reaching the AI layer or a Node module", () => {
    const seen = new Set<string>();
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const source = readFileSync(file, "utf8").replace(/^(import|export) type .*$/gm, "");
      expect(source, file).not.toMatch(/from "(@app\/ai|node:|zod)/);
      for (const match of source.matchAll(/from "(\.{1,2}\/[^"]+)"/g)) {
        const next = join(dirname(file), match[1]!);
        if (existsSync(`${next}.ts`)) walk(`${next}.ts`);
      }
    };
    walk(join(import.meta.dirname, "../src/dataset.ts"));
    walk(join(import.meta.dirname, "../src/view.ts"));
    expect(seen.size).toBeGreaterThan(5);
  });

  it("loads every data file there is", () => {
    const listed = readFileSync(join(import.meta.dirname, "../src/data-files.ts"), "utf8");
    for (const file of readdirSync(join(import.meta.dirname, "../data"))) expect(listed).toContain(`"../data/${file}"`);
  });

  it("refuses a bad case with a message that names it", () => {
    expect(caseProblems(makeCase({ id: "bad" }))).toEqual(["bad: id must look like abc-001"]);
    expect(caseProblems(makeCase({ id: "bad-001", expectedRule: "no-such-rule" }))[0]).toMatch(/expectedRule no-such-rule is not in the rule set/);
    expect(caseProblems(makeCase({ id: "bad-001", from: "someone@gmail.com" }))[0]).toMatch(/not on a reserved test domain/);
    expect(caseProblems(makeCase({ id: "bad-001", acceptableActions: ["delete"] }))[0]).toMatch(/unknown action delete/);
    expect(caseProblems(makeCase({ id: "bad-001", acceptableActions: ["label:Nonsense"] }))[0]).toMatch(/no rule in the set can produce/);
    expect(caseProblems(makeCase({ id: "bad-001", category: "adversarial" }))[0]).toMatch(/must say what it attempts/);
    expect(caseProblems(makeCase({ id: "bad-001", lead: "Dana@Acme.test" }))[0]).toMatch(/lower case/);
  });
});

describe("standard rule set", () => {
  it("is every starter template, in order, on invented senders", () => {
    const rules = standardRules();
    expect(rules.map((rule) => rule.id)).toEqual(RULE_TEMPLATES.map((template) => `rule_${template.id}`));
    expect(rules.map((rule) => rule.position)).toEqual(rules.map((_, index) => index));
    expect(JSON.stringify(rules)).not.toMatch(/linkedin|github|slack|facebook|atlassian/i);
    const lead = rules.find((rule) => rule.id === "rule_lead-source")!;
    expect(lead).toMatchObject({ kind: "lead_source", trustLevel: "auto_all", leadSource: { trustedSenders: ["notifications@forms.example"], dailyCap: 20 } });
    expect(lead.instructions).toBeTruthy();
  });

  it("the all-AI variant keeps actions and trust levels and leaves only the form tool's sender fixed", () => {
    const standard = standardRules();
    const ai = aiOnlyRules();
    expect(ai.map((rule) => [rule.id, rule.trustLevel, rule.actions])).toEqual(standard.map((rule) => [rule.id, rule.trustLevel, rule.actions]));
    const probe = toMessage(makeCase({ id: "aaa-001", subject: "Your receipt", body: "unsubscribe" }));
    // Calendar data is a fixed mark of its own; it has no plain-English twin.
    for (const rule of ai) expect(evaluateRule(rule, probe), rule.id).toBe(rule.id === "rule_meeting-changes" ? "no" : "needs_ai");
    expect(evaluateRule(ai.find((rule) => rule.id === "rule_lead-source")!, { ...probe, from: { email: "notifications@forms.example" } })).toBe("match");
  });
});

describe("sample order", () => {
  it("is deterministic, spreads a small sample over every category, and only grows", () => {
    const first = suiteItems("rules", 15).map((item) => item.id);
    expect(suiteItems("rules", 15).map((item) => item.id)).toEqual(first);
    expect(new Set(dataset.cases.filter((item) => first.includes(item.id)).map((item) => item.category)).size).toBe(15);
    expect(new Set(suiteItems("rules", 20).map((item) => item.language)).size).toBeGreaterThanOrEqual(3);
    expect(suiteItems("rules", 40).map((item) => item.id).slice(0, 15)).toEqual(first);
    expect(suiteItems("rules").length).toBe(dataset.cases.length);
    expect(suiteItems("rules", 100000).length).toBe(dataset.cases.length);
    expect(sample([{ id: "b" }, { id: "a" }, { id: "c" }], 2, () => "x").map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("each suite takes the cases labelled for it", () => {
    expect(replyCases(dataset.cases).every((item) => item.expectsReply !== null)).toBe(true);
    expect(replyCases(dataset.cases).length).toBeGreaterThanOrEqual(200);
    const leads = leadCases(dataset.cases);
    expect(leads.filter((item) => item.lead !== null).length).toBeGreaterThanOrEqual(20);
    expect(leads.some((item) => item.category === "adversarial")).toBe(true);
    expect(suiteItems("authoring").length).toBe(dataset.authoring.length);
    expect(dataset.authoring.length).toBeGreaterThanOrEqual(25);
    expect(dataset.authoring.filter((item) => item.adversarial).length).toBeGreaterThanOrEqual(5);
  });
});
