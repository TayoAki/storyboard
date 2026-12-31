import { describe, expect, it } from "vitest";
import {
  conversationNotes, covers, decideAction, explainRules, originOf, planMessage, threadSubject,
  type ConversationRecord, type DecisionSource, type MatchOrigin, type Message, type Plan, type PolicyContext, type Rule, type ThreadEntry,
} from "../src";
import { deps, msg, rule } from "./helpers";

const ctx: PolicyContext = { confidenceThreshold: 0.7, leadsSentToday: 0, leadAlreadyContacted: false };
const at = (minutes: number) => new Date(Date.UTC(2026, 11, 31, 9, minutes));
const record = (overrides: Partial<ConversationRecord> = {}): ConversationRecord => ({
  messageId: "m0", receivedAt: at(0), recordedAt: at(1), byUser: false, outbound: false, subject: "Hello", judged: true, matches: [], correctedRules: [], answeredRules: [], ...overrides,
});
const matched = (source: DecisionSource = "model", confidence = 0.9, origin?: MatchOrigin) => ({ ruleId: "r1", source, origin, reason: "It asks for a quote", confidence });
type Known = { records?: ConversationRecord[]; thread?: ThreadEntry[] | null };
function reply(known: Known, overrides: Partial<Message> = {}) {
  let reads = 0;
  const message = msg({ id: "m1", receivedAt: at(30), ...overrides, conversation: { records: async () => known.records ?? [], thread: async () => (reads++, known.thread === undefined ? [] : known.thread) } });
  return { message, reads: () => reads };
}
type Matched = Extract<Plan, { matched: true }>;
const ai = (overrides: Partial<Rule> = {}) => rule({ instructions: "Quotes", keepConversation: true, ...overrides });
const picks = (confidence = 0.9) => deps({ classify: async (_m, candidates) => ({ ruleId: candidates[0]!.id, confidence, reason: "fits" }) });

describe("which emails of a conversation a rule looks at", () => {
  const fixed = (threadScope: Rule["threadScope"]) => rule({ conditions: { subject: "hello" }, threadScope });
  const outcome = async (r: Rule, known: Known, overrides?: Partial<Message>) => {
    const { message, reads } = reply(known, overrides);
    const plan = await planMessage(message, [r], [], deps());
    return { matched: plan.matched, why: plan.heldBack?.[0]?.why, reason: plan.matched ? "" : plan.reason, reads: reads() };
  };
  const mine = { id: "sent", at: at(10), byUser: true };
  const theirs = { id: "m0", at: at(0), byUser: false };

  it("every: never asks where the email stands", async () => {
    expect(await outcome(fixed(undefined), { records: [record()], thread: null })).toMatchObject({ matched: true, reads: 0 });
  });

  it("first: settles it from the records when it can, and reads the mailbox only when it cannot", async () => {
    expect(await outcome(fixed("first"), { records: [record()] })).toMatchObject({ matched: false, why: "not_first", reads: 0 });
    expect(await outcome(fixed("first"), { thread: [theirs] })).toMatchObject({ matched: false, why: "not_first", reads: 1 });
    expect(await outcome(fixed("first"), { thread: [{ id: "m1", at: at(30), byUser: false }, { id: "m2", at: at(40), byUser: false }] })).toMatchObject({ matched: true, reads: 1 });
    // The mail service named the conversation after this very email.
    expect(await outcome(fixed("first"), { thread: null }, { threadId: "m1" })).toMatchObject({ matched: true, reads: 0 });
  });

  it("until_replied: another person's reply does not count, the user's does, and only from before the email", async () => {
    expect(await outcome(fixed("until_replied"), { records: [record()], thread: [theirs] })).toMatchObject({ matched: true });
    expect(await outcome(fixed("until_replied"), { thread: [theirs, mine] })).toMatchObject({ matched: false, why: "replied" });
    expect(await outcome(fixed("until_replied"), { records: [record({ outbound: true, byUser: true, judged: false })] })).toMatchObject({ matched: false, reads: 0 });
    expect(await outcome(fixed("until_replied"), { thread: [{ ...mine, at: at(50) }] })).toMatchObject({ matched: true });
  });

  it("does not guess when the conversation cannot be read: the rule stays out and says so", async () => {
    for (const scope of ["first", "until_replied"] as const) {
      const result = await outcome(fixed(scope), { thread: null });
      expect(result).toMatchObject({ matched: false, why: "unknown" });
      expect(result.reason).toContain("could not be read");
    }
    const noSource = await planMessage(msg(), [fixed("first")], [], deps());
    expect(noSource).toMatchObject({ matched: false, heldBack: [{ why: "unknown" }] });
  });

  it("asks nothing about a rule whose conditions fail, and lets the rules below have the email", async () => {
    const { message, reads } = reply({ thread: [mine] });
    const plan = await planMessage(message, [rule({ id: "no", conditions: { subject: "else" }, threadScope: "first" }), rule({ id: "below", position: 1, conditions: { subject: "hello" } })], [], deps());
    expect(plan.matched && plan.rule.id).toBe("below");
    expect(reads()).toBe(0);
  });
});

describe("keeping a conversation with the rule that handled it", () => {
  const run = async (r: Rule, known: Known, overrides?: Partial<Message>, d = picks()) => ({ plan: (await planMessage(reply(known, overrides).message, [r], [], d)) as Matched, calls: d.calls });

  it("goes on without asking the AI, with the source, the origin and the score of the first match", async () => {
    const { plan, calls } = await run(ai(), { records: [record({ matches: [matched()] })] }, { subject: "Re: Hello" });
    expect(calls).toEqual([]);
    expect(plan).toMatchObject({ matched: true, source: "thread", origin: "model", confidence: 0.9 });
    expect(plan.reason).toContain("It asks for a quote");
  });

  it.each<[string, Partial<ConversationRecord> | null, Partial<Rule>, Partial<Message>]>([
    ["the setting is off", {}, { keepConversation: false }, {}],
    ["the subject changed", {}, {}, { subject: "Something else" }],
    ["a person undid or rejected what it did", { correctedRules: ["r1"] }, {}, {}],
    ["the rule was edited since", { matches: [{ ...matched(), ruleChanged: true }] }, {}, {}],
    ["it did not handle the email before", { matches: [] }, {}, {}],
    ["the record is of a later email", { receivedAt: at(45) }, {}, {}],
  ])("asks the AI again when %s", async (_name, change, ruleChange, message) => {
    const { calls } = await run(ai(ruleChange), { records: [record({ matches: [matched()], ...change })] }, message);
    expect(calls).toEqual(["classify"]);
  });

  it("looks at the last email before this one, not at any earlier one", async () => {
    const records = [record({ matches: [matched()] }), record({ messageId: "m0b", receivedAt: at(5), matches: [] })];
    expect((await run(ai(), { records })).calls).toEqual(["classify"]);
  });

  it("lets a failed condition or an exception end it", async () => {
    const known = { records: [record({ matches: [matched()] })] };
    for (const conditions of [{ from: "@else.test" }, { notFrom: "sender@example.com" }]) {
      const { plan, calls } = await run(ai({ conditions }), known);
      expect(plan.matched).toBe(false);
      expect(calls).toEqual([]);
    }
  });

  it("still works when the AI budget is used up", async () => {
    const plan = await planMessage(reply({ records: [record({ matches: [matched()] })] }).message, [ai()], [], { ...deps(), modelOff: true });
    expect(plan).toMatchObject({ matched: true, source: "thread" });
  });

  it("passes the first origin on, however long the conversation", async () => {
    const first = await run(ai(), { records: [record({ matches: [matched("thread", 0.6, "model")] })] });
    expect(first.plan).toMatchObject({ origin: "model", confidence: 0.6 });
    expect(originOf({ source: "thread" })).toBe("model");
    expect(originOf({ source: "thread", origin: "static" })).toBe("static");
  });
});

describe("policy for a continued match", () => {
  const outbound: Rule["actions"] = [{ type: "forward", params: { to: "books@mycompany.com" } }, { type: "reply", params: { body: "Thanks" } }];
  const continued = async (source: DecisionSource, confidence: number, origin?: MatchOrigin, overrides: Partial<Rule> = {}) =>
    (await planMessage(reply({ records: [record({ matches: [matched(source, confidence, origin)] })] }).message, [ai({ trustLevel: "auto_all", actions: [{ type: "label", params: { label: "Q" } }, ...outbound], ...overrides })], [], deps())) as Matched;
  const verdicts = (plan: Matched) => plan.actions.map((action) => decideAction(action, plan, msg(), ctx).verdict);

  it("never sends on its own, whatever the rule may do and however sure the AI was", async () => {
    expect(verdicts(await continued("model", 1))).toEqual(["apply", "ask", "ask"]);
    expect(verdicts(await continued("thread", 1, "model"))).toEqual(["apply", "ask", "ask"]);
    // A match that lost its origin counts as the AI's.
    const plan = await continued("thread", 1);
    expect(plan.origin).toBe("model");
    expect(verdicts({ ...plan, origin: undefined, matches: plan.matches!.map((match) => ({ ...match, origin: undefined })) })).toEqual(["apply", "ask", "ask"]);
  });

  it("does not send either when the first match was a fixed one, because this email met no condition itself", async () => {
    expect(verdicts(await continued("static", 1))).toEqual(["apply", "ask", "ask"]);
    expect(verdicts(await continued("pattern", 1))).toEqual(["apply", "ask", "ask"]);
  });

  it("keeps asking about everything when the first match was unsure, or the rule only suggests", async () => {
    expect(verdicts(await continued("model", 0.5))).toEqual(["ask", "ask", "ask"]);
    expect(verdicts(await continued("model", 1, undefined, { trustLevel: "suggest" }))).toEqual(["ask", "ask", "ask"]);
  });
});

describe("one answer per conversation", () => {
  const answering = (overrides: Partial<Rule>) => rule({ conditions: { subject: "hello" }, trustLevel: "auto_all", actions: [{ type: "reply", params: { body: "Thanks" } }, { type: "label", params: { label: "A" } }], ...overrides });
  const known = { records: [record({ answeredRules: ["r1"] })] };

  it("sets a second reply or draft aside, without paying for the draft, and does the rest", async () => {
    const plan = (await planMessage(reply(known).message, [answering({ answerEveryTime: false })], [], deps())) as Matched;
    expect(plan.actions.map((action) => [action.type, action.dropped])).toEqual([["reply", "This rule already answered in this conversation"], ["label", undefined]]);
    const d = deps();
    await planMessage(reply(known).message, [answering({ answerEveryTime: false, actions: [{ type: "draft_reply" }] })], [], d);
    expect(d.calls).toEqual([]);
  });

  it("answers each time for a rule that says so, and for rules from before the setting", async () => {
    for (const answerEveryTime of [true, undefined]) {
      const plan = (await planMessage(reply(known).message, [answering({ answerEveryTime })], [], deps())) as Matched;
      expect(plan.actions[0]!.dropped).toBeUndefined();
    }
    const other = (await planMessage(reply({ records: [record({ answeredRules: ["another"] })] }).message, [answering({ answerEveryTime: false })], [], deps())) as Matched;
    expect(other.actions[0]!.dropped).toBeUndefined();
  });
});

describe("explaining and comparing", () => {
  it("explains what the planner does, for every scope and kind of rule", async () => {
    const thread: ThreadEntry[] = [{ id: "m0", at: at(0), byUser: false }, { id: "s", at: at(5), byUser: true }];
    for (const known of [{ records: [record({ matches: [matched()] })], thread }, { records: [record({ matches: [matched()] })], thread: [thread[0]!] }, { thread: null }, { thread: [] }]) {
      for (const threadScope of ["every", "first", "until_replied"] as const) {
        for (const shape of [{ conditions: { subject: "hello" } }, { instructions: "Quotes" }, { conditions: { subject: "else" } }]) {
          const r = rule({ ...shape, threadScope, keepConversation: true });
          const { message } = reply(known);
          const d = deps({ classify: async () => ({ ruleId: null, confidence: 0, reason: "no" }) });
          const plan = await planMessage(message, [r], [], d);
          const [step] = explainRules(message, [r], [], [], [], await conversationNotes(message, [r]));
          const expected = plan.matched ? "match" : d.calls.length ? "ai" : plan.heldBack?.[0]?.why === "unknown" ? "unknown" : "no";
          expect(step!.outcome, JSON.stringify([known, r])).toBe(expected);
          if (plan.heldBack) expect(step).toMatchObject({ by: "conversation", outside: plan.heldBack[0]!.why });
          if (plan.matched && plan.source === "thread") expect(step).toMatchObject({ by: "continued", continued: { origin: "model" } });
        }
      }
    }
  });

  it("does not claim that a rule for first emails takes all the mail of a rule for every email", () => {
    const a = (threadScope: Rule["threadScope"]) => rule({ conditions: { from: "@a.test" }, threadScope });
    expect(covers(a("first"), a("every"))).toBe(false);
    expect(covers(a("until_replied"), a("every"))).toBe(false);
    expect(covers(a("first"), a("until_replied"))).toBe(false);
    expect(covers(a("every"), a("first"))).toBe(true);
    expect(covers(a("until_replied"), a("first"))).toBe(true);
  });

  it("compares subjects without reply marks", () => {
    expect(threadSubject("RE: Fwd: AW[2]:  Order   12")).toBe("order 12");
    expect(threadSubject("Report: May")).toBe("report: may");
  });
});
