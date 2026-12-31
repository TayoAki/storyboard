import { describe, expect, it } from "vitest";
import { analyseRules, covers, sharedMail, type Rule, type SenderPattern } from "../src";
import { rule } from "./helpers";

const make = (id: string, overrides: Partial<Rule>): Rule => rule({ id, name: id, ...overrides });
const analyse = (rules: Rule[], patterns: SenderPattern[] = [], sets: Record<string, { setId: string; setMayBeOff: boolean }> = {}) =>
  analyseRules(rules.map((entry, position) => ({ rule: { ...entry, position }, ...sets[entry.id] })), patterns);
const pattern = (ruleId: string, field: "from" | "subject", value: string, exclude = false): SenderPattern => ({ ruleId, field, value, exclude });

describe("does one rule surely take another's mail", () => {
  const c = (a: Partial<Rule>, b: Partial<Rule>, patterns: SenderPattern[] = []) => covers(make("a", a), make("b", b), patterns);

  it("proves it from senders and words", () => {
    expect(c({ conditions: { from: "@shop.test" } }, { conditions: { from: "billing@shop.test", subject: "receipt" } })).toBe(true);
    expect(c({ conditions: { from: "billing@shop.test" } }, { conditions: { from: "@shop.test" } })).toBe(false);
    // "@shop.test" does not match a subdomain, so it does not cover one either.
    expect(c({ conditions: { from: "@shop.test" } }, { conditions: { from: "a@mail.shop.test" } })).toBe(false);
    expect(c({ conditions: { subject: "invoice" } }, { conditions: { subject: "New INVOICE, invoice due" } })).toBe(true);
    expect(c({ conditions: { subject: "invoice" } }, { conditions: { subject: "invoice, receipt" } })).toBe(false);
    expect(c({ conditions: { subject: "invoice" } }, { conditions: { body: "invoice" } })).toBe(false);
    expect(c({ conditions: { from: "@a.test", subject: "x" } }, { conditions: { from: "@a.test" } })).toBe(false);
    expect(c({ conditions: { mailType: "bulk" } }, { conditions: { mailType: "bulk", category: "News" } })).toBe(true);
  });

  it("reads “any” as separate ways in, on either side", () => {
    expect(c({ matchMode: "any", conditions: { from: "@a.test", subject: "x" } }, { conditions: { from: "@a.test" } })).toBe(true);
    expect(c({ conditions: { from: "@a.test" } }, { matchMode: "any", conditions: { from: "@a.test", subject: "x" } })).toBe(false);
  });

  it("never relies on what the AI would say, but counts every email the AI could pick", () => {
    expect(c({ conditions: { from: "@a.test" }, instructions: "bills" }, { conditions: { from: "@a.test" } })).toBe(false);
    expect(c({ conditions: { from: "@a.test" } }, { conditions: { from: "@a.test" }, instructions: "bills" })).toBe(true);
    expect(c({ conditions: { from: "@a.test" } }, { instructions: "bills" })).toBe(false);
    expect(c({ conditions: { from: "@a.test" } }, { matchMode: "any", conditions: { from: "@a.test" }, instructions: "bills" })).toBe(false);
  });

  it("lets an exception break the proof unless the other rule has it too or cannot meet it", () => {
    const b = { conditions: { from: "billing@shop.test" } };
    expect(c({ conditions: { from: "@shop.test", notFrom: "@shop.test" } }, b)).toBe(false);
    expect(c({ conditions: { from: "@shop.test", notFrom: "news@shop.test" } }, b)).toBe(true);
    expect(c({ conditions: { from: "@shop.test", notSubject: "draft" } }, b)).toBe(false);
    expect(c({ conditions: { from: "@shop.test", notSubject: "final draft" } }, { conditions: { from: "@shop.test", notSubject: "draft" } })).toBe(true);
  });

  it("counts learned patterns, both ways", () => {
    const a = { conditions: { from: "@shop.test" } };
    const b = { conditions: { from: "billing@shop.test" } };
    expect(c(a, b, [pattern("b", "from", "x@else.test")])).toBe(false);
    expect(c(a, b, [pattern("a", "from", "billing@shop.test", true)])).toBe(false);
    expect(c({ instructions: "bills" }, b, [pattern("a", "from", "@shop.test")])).toBe(true);
  });

  it("says nothing about a rule that matches nothing", () => {
    expect(c({ conditions: { from: "@a.test" } }, {})).toBe(false);
  });
});

describe("findings for a list of rules", () => {
  const wide = make("wide", { conditions: { from: "@shop.test" } });
  const narrow = make("narrow", { conditions: { from: "billing@shop.test" } });

  it("reports a rule that is never reached, but not when the one above lets others act, is off, or sits below", () => {
    expect(analyse([wide, narrow])).toEqual([{ kind: "unreachable", ruleId: "narrow", byIds: ["wide"], side: "above" }]);
    expect(analyse([{ ...wide, continueMatching: true }, narrow])).toEqual([]);
    expect(analyse([{ ...wide, enabled: false }, narrow])).toEqual([]);
    expect(analyse([wide, { ...narrow, enabled: false }])).toEqual([]);
    expect(analyse([narrow, wide])).toEqual([]);
  });

  it("sees several rules that take everything between them", () => {
    const a = make("a", { conditions: { from: "@a.test" } });
    const b = make("b", { conditions: { from: "@b.test" } });
    expect(analyse([a, b, make("both", { conditions: { from: "x@a.test, y@b.test" } })])).toEqual([{ kind: "unreachable", ruleId: "both", byIds: ["a", "b"], side: "above" }]);
    expect(analyse([a, b, make("more", { conditions: { from: "x@a.test, y@c.test" } })])).toEqual([]);
  });

  it("sees an AI rule that a fixed rule further down always beats", () => {
    const ai = make("ai", { conditions: { from: "@shop.test" }, instructions: "refunds" });
    expect(analyse([ai, wide])).toEqual([{ kind: "unreachable", ruleId: "ai", byIds: ["wide"], side: "below" }]);
    expect(analyse([{ ...ai, continueMatching: true }, wide])).toEqual([]);
    // With a way in that needs no AI, it can still win.
    expect(analyse([ai, wide], [pattern("ai", "from", "vip@shop.test")])).toEqual([]);
  });

  it("does not say so of a rule with its own check, which goes first when it is higher up", () => {
    const rules = [make("cold", { conditions: { from: "@shop.test" }, instructions: "pitches" }), wide].map((rule, position) => ({ rule: { ...rule, position }, ownCheck: rule.id === "cold" }));
    expect(analyseRules(rules)).toEqual([]);
  });

  it("does not rely on a rule whose set can be off, unless both are in that set", () => {
    const timed = { setId: "s", setMayBeOff: true };
    expect(analyse([wide, narrow], [], { wide: timed })).toEqual([]);
    expect(analyse([wide, narrow], [], { wide: timed, narrow: timed })).toHaveLength(1);
  });

  it("reports duplicates once, whatever the spelling, and says whether they do the same", () => {
    const a = make("a", { conditions: { subject: "Receipt, invoice" }, actions: [{ type: "archive" }, { type: "star" }] });
    const b = make("b", { conditions: { subject: "invoice,receipt " }, matchMode: "any", actions: [{ type: "star" }, { type: "archive" }] });
    expect(analyse([a, b])).toEqual([{ kind: "duplicate", ruleId: "b", otherId: "a", sameActions: true, blocked: true }]);
    expect(analyse([a, { ...b, actions: [{ type: "archive", delayMinutes: 60 }, { type: "star" }] }])).toEqual([{ kind: "duplicate", ruleId: "b", otherId: "a", sameActions: false, blocked: true }]);
    expect(analyse([make("x", { instructions: "Bills " }), make("y", { instructions: "bills" })])).toEqual([{ kind: "duplicate", ruleId: "y", otherId: "x", sameActions: true, blocked: false }]);
  });
});

describe("rules that met on real emails", () => {
  it("counts emails both matched, and emails only one got though the other fits by sender and subject", () => {
    const a = make("a", { conditions: { from: "@shop.test" } });
    const b = make("b", { conditions: { subject: "receipt" } });
    const text = make("text", { conditions: { from: "@shop.test", body: "hello" } });
    const ai = make("ai", { conditions: { from: "@shop.test" }, instructions: "x" });
    const mail = (subject: string, ruleIds: string[]) => ({ fromEmail: "x@shop.test", subject, ruleIds });
    const result = sharedMail([mail("Receipt 1", ["a"]), mail("receipt 2", ["a", "b"]), mail("Hi", ["a"]), mail("receipt 3", []), mail("receipt 4", ["deleted"])], [a, b, text, ai]);
    expect(result).toEqual([{ ruleId: "a", otherId: "b", together: 1, missed: 1 }]);
    expect(sharedMail([mail("Receipt 1", ["a"])], [a, { ...b, conditions: { subject: "receipt", notFrom: "@shop.test" } }])).toEqual([]);
  });
});
