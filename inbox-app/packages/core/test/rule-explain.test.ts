import { describe, expect, it } from "vitest";
import { evaluateRule, explainRules, keepUnmentioned, type Conditions, type Message, type Rule, type RuleBody } from "../src";
import { msg, rule } from "./helpers";

const make = (id: string, position: number, overrides: Partial<Rule>): Rule => rule({ id, name: id, position, ...overrides });
const brief = (steps: ReturnType<typeof explainRules>) => steps.map((step) => [step.rule.id, step.outcome, step.walk]);

describe("explaining a walk through the rules", () => {
  const email = msg({ from: { email: "a@shop.test" }, subject: "Your receipt" });
  const receipts = { conditions: { subject: "receipt" } };

  it("stops at the first fixed match, and says which rules were not reached", () => {
    const steps = explainRules(email, [make("off", 0, { ...receipts, enabled: false }), make("no", 1, { conditions: { from: "@else.test" } }), make("yes", 2, receipts), make("late", 3, receipts)], []);
    expect(brief(steps)).toEqual([["off", "off", "reached"], ["no", "no", "reached"], ["yes", "match", "reached"], ["late", "match", "stopped"]]);
    expect(steps[3]!.endedBy).toBe("yes");
    expect(steps[1]!.checks).toEqual([{ field: "from", wanted: "@else.test", found: "a@shop.test", ok: false }]);
  });

  it("goes on after a rule that allows it, and marks an AI rule a fixed match beat", () => {
    const steps = explainRules(email, [make("ai", 0, { instructions: "bills" }), make("aiMore", 1, { instructions: "bills", continueMatching: true }), make("first", 2, { ...receipts, continueMatching: true }), make("second", 3, receipts)], []);
    expect(brief(steps)).toEqual([["ai", "ai", "skipped_ai"], ["aiMore", "ai", "reached"], ["first", "match", "reached"], ["second", "match", "reached"]]);
  });

  it("reaches a rule with its own check before a fixed rule further down", () => {
    const steps = explainRules(email, [make("cold", 0, { instructions: "pitches" }), make("fixed", 1, receipts)], [], [], ["cold"]);
    expect(brief(steps)).toEqual([["cold", "ai", "reached"], ["fixed", "match", "reached"]]);
  });

  it("names the learned pattern or the exception that decided", () => {
    const steps = explainRules(
      email,
      [make("never", 0, receipts), make("except", 1, { conditions: { subject: "receipt", notFrom: "@shop.test" } }), make("always", 2, { instructions: "x" })],
      [{ ruleId: "never", field: "from", value: "a@shop.test", exclude: true }, { ruleId: "except", field: "from", value: "a@shop.test", exclude: false }, { ruleId: "always", field: "subject", value: "receipt", exclude: false }],
    );
    expect(steps.map((step) => [step.outcome, step.by])).toEqual([["no", "learned_never"], ["no", "exclusion"], ["match", "learned_always"]]);
  });

  it("does not guess about what could not be read, and still answers when it makes no difference", () => {
    const body = { conditions: { body: "thanks", from: "@shop.test" } };
    const outcome = (overrides: Partial<Rule>) => explainRules(email, [make("r", 0, overrides)], [], ["body"])[0]!;
    expect(outcome(body)).toMatchObject({ outcome: "unknown", checks: [{ field: "from", ok: true }, { field: "body", ok: null }] });
    expect(outcome({ ...body, matchMode: "any" }).outcome).toBe("match");
    expect(outcome({ conditions: { ...body.conditions, from: "@else.test" } }).outcome).toBe("no");
  });

  it("agrees with the matcher on every combination of conditions", () => {
    const messages: Message[] = [email, msg({ cc: ["team@co.test"], senderCategory: "Customers", headers: { listId: "x", calendar: { method: "request" } }, bodyText: "thanks", attachments: [{ id: "a", name: "bill.pdf", type: "application/pdf", size: 9 }] })];
    const options: Conditions[] = [{ from: "@shop.test" }, { cc: "@co.test" }, { category: "customers" }, { mailType: "bulk" }, { mailType: "personal" }, { body: "thanks" }, { notSubject: "receipt" }, { to: "me@mycompany.com" }, { attachment: "pdf" }, { calendar: "invite" }, {}];
    let compared = 0;
    for (const message of messages) for (const a of options) for (const b of options) for (const matchMode of ["all", "any"] as const) for (const instructions of [null, "x"]) {
      const candidate = make("r", 0, { conditions: { ...a, ...b }, matchMode, instructions });
      const expected = { match: "match", no: "no", needs_ai: "ai" }[evaluateRule(candidate, message)];
      expect(explainRules(message, [candidate], [])[0]!.outcome, JSON.stringify(candidate.conditions)).toBe(expected);
      compared++;
    }
    for (const instructions of [null, "x"]) for (const trustedSenders of [["a@shop.test"], ["b@shop.test"], []]) {
      const lead = make("r", 0, { kind: "lead_source", instructions, leadSource: { trustedSenders, template: { subject: "", body: "" }, dailyCap: 1 } });
      expect(explainRules(email, [lead], [])[0]!.outcome).toBe({ match: "match", no: "no", needs_ai: "ai" }[evaluateRule(lead, email)]);
      compared++;
    }
    expect(compared).toBe(2 * 121 * 4 + 6);
  });
});

describe("laying a suggested change over a rule", () => {
  const { id: _id, position: _position, ...base } = make("r", 0, {
    enabled: false, continueMatching: true, conditions: { subject: "receipt", notFrom: "@boss.test", mailType: "bulk" },
    actions: [{ type: "label", params: { label: "A" }, delayMinutes: 60 }, { type: "archive", delayMinutes: 2880, cancelIf: ["replied"] }, { type: "notify", params: { channelId: "c1" } }],
  });
  const current: RuleBody = base;
  const proposed: RuleBody = { ...current, enabled: true, continueMatching: undefined, conditions: { subject: "invoice" }, actions: [{ type: "label", params: { label: "B" } }, { type: "archive" }] };

  it("keeps what was not mentioned, including actions the assistant cannot write", () => {
    const result = keepUnmentioned(current, proposed, ["enabled", "continueMatching", "conditions.notFrom", "conditions.mailType", "timing.0", "timing.1"]);
    expect(result).toEqual({ ...current, conditions: { subject: "invoice", notFrom: "@boss.test", mailType: "bulk" }, actions: [{ ...current.actions[0], params: { label: "B" } }, current.actions[1], current.actions[2]] });
  });

  it("lets a stated removal through", () => {
    const result = keepUnmentioned(current, proposed, ["enabled"]);
    expect(result).toMatchObject({ enabled: false, conditions: { subject: "invoice" }, actions: [{ type: "label" }, { type: "archive" }, { type: "notify" }] });
    expect(result.actions[1]).toEqual({ type: "archive" });
  });
});
