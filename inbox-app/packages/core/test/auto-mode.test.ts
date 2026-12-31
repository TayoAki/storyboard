import { describe, expect, it } from "vitest";
import { decideAction, type ActionType, type Message, type Plan, type PlannedAction, type PolicyContext, type Rule } from "../src";

const message = (extra: Partial<Message> = {}): Message => ({ id: "m", threadId: "t", from: { email: "ana@client.test" }, to: [], subject: "s", bodyText: "", receivedAt: new Date(), isOutbound: false, authPass: true, ...extra });
const PARAMS: Partial<Record<ActionType, Record<string, string>>> = { reply: { body: "Thanks" }, forward: { to: "books@mine.test" }, send_lead_email: { to: "Ana@client.test", subject: "Hi", body: "Hi" }, call_tool: { step: "x" } };
type Options = { source?: "static" | "pattern" | "model" | "thread"; confidence?: number; rule?: Partial<Rule>; action?: Partial<PlannedAction>; message?: Partial<Message>; ctx?: Partial<PolicyContext> };
function decide(type: ActionType, { source = "model", confidence = 0.95, ...o }: Options = {}) {
  const rule = { id: "r", name: "r", enabled: true, kind: "standard", conditions: {}, matchMode: "all", trustLevel: "auto_all", actions: [], position: 0, leadSource: { trustedSenders: [], template: { subject: "", body: "" }, dailyCap: 5 }, ...o.rule } as unknown as Rule;
  const plan = { matched: true, rule, source, reason: "", confidence, actions: [], ...(source === "thread" ? { origin: "model" } : {}) } as unknown as Extract<Plan, { matched: true }>;
  return decideAction({ type, params: PARAMS[type] ?? {}, generated: false, ...o.action }, plan, message(o.message), { confidenceThreshold: 0.7, leadsSentToday: 0, leadAlreadyContacted: false, auto: { minConfidence: 0.9 }, ...o.ctx });
}
const SENDS: ActionType[] = ["reply", "forward", "send_lead_email"];

describe("auto mode", () => {
  it("lets an email of a rule the AI chose go out, and says so", () => {
    for (const type of SENDS) expect(decide(type), type).toMatchObject({ verdict: "apply", auto: true, reason: expect.stringMatching(/^Auto mode: /) });
    for (const type of SENDS) expect(decide(type, { ctx: { auto: null } }), type).toMatchObject({ verdict: "ask" });
    for (const type of SENDS) expect(decide(type, { ctx: { auto: undefined } }), type).toMatchObject({ verdict: "ask" });
  });

  it("does not count what could go out anyway", () => {
    expect(decide("reply", { source: "static" }).auto).toBeUndefined();
    expect(decide("send_lead_email", { source: "static", action: { params: { to: "lead@client.test" } } })).toEqual({ verdict: "apply", reason: "Trusted lead source, fixed template, under daily cap" });
    expect(decide("label").auto).toBeUndefined();
  });

  it("never writes to an address that is only named in the email", () => {
    for (const source of ["model", "pattern"] as const) {
      expect(decide("send_lead_email", { source, confidence: 1, action: { params: { to: "victim@elsewhere.test" } } })).toMatchObject({ verdict: "ask", reason: expect.stringContaining("somebody else") });
    }
  });

  it("keeps every other limit", () => {
    for (const type of SENDS) {
      const held: Record<string, Options> = {
        "rule asks before sending": { rule: { trustLevel: "auto_reversible" } }, "rule only proposes": { rule: { trustLevel: "suggest" } },
        "not sure enough": { confidence: 0.89 }, "no usable confidence": { confidence: NaN }, "forged sender": { message: { authPass: false } },
        "written by the AI": { action: { generated: true } }, "carried on in a conversation": { source: "thread" },
        "category chosen by the AI": { rule: { conditions: { category: "x" } }, message: { senderCategoryFilled: true } },
        "sent by a machine": { message: { headers: { autoSubmitted: "auto-replied" } } },
      };
      for (const [why, options] of Object.entries(held)) expect(decide(type, options).verdict, `${type}: ${why}`).toBe("ask");
    }
    expect(decide("send_lead_email", { ctx: { leadsSentToday: 5 } }).verdict).toBe("ask");
    expect(decide("send_lead_email", { ctx: { leadAlreadyContacted: true } }).verdict).toBe("skip");
    expect(decide("call_tool").verdict).toBe("ask");
    // The mailbox's general level counts too, when it is the stricter one.
    expect(decide("reply", { confidence: 0.92, ctx: { confidenceThreshold: 0.95 } }).verdict).toBe("ask");
  });
});
