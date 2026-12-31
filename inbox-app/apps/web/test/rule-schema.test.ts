import { decideAction, TIER, type Message, type Plan, type PlannedAction, type Rule } from "@app/core";
import { describe, expect, it } from "vitest";
import { draftFromRule, emptyDraft, payloadFromDraft, validateDraft, type SavedRule } from "@/components/rules/draft";
import { describeRule } from "@/components/rules/summary";
import { actionPhrase, choicesIn, fieldFor, OFFERED } from "@/components/rules/actions";
import { delayNote, explainTrust } from "@/components/rules/trust";
import { ACTION_TYPES } from "@/lib/rule-actions";
import { parseRule, unknownPlaceholders } from "@/lib/rule-schema";

// Moved here from apps/worker/test/rules.test.ts: these check web-app code and need no database.

const valid = { name: "Receipts", conditions: { subject: "receipt, invoice" }, actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }] };
const leadSource = { trustedSenders: ["Notifications@Forms.example"], template: { subject: "Thanks, {{first_name}}", body: "Hi {{name}} from {{company}}" }, dailyCap: 20 };
const paths = (input: unknown) => {
  const result = parseRule(input);
  return result.ok ? [] : result.issues.map((issue) => issue.path);
};

describe("rule schema", () => {
  it("accepts a standard rule and stores only what each action uses", () => {
    const result = parseRule({ ...valid, actions: [{ type: "label", params: { label: " Receipts ", to: "x@evil.test" } }, { type: "archive", params: { to: "x@evil.test" } }] });
    expect(result.ok && result.rule).toMatchObject({
      name: "Receipts", kind: "standard", trustLevel: "auto_reversible", leadSource: null,
      actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }],
    });
  });

  it("names the field for each problem", () => {
    expect(paths({ ...valid, name: " " })).toEqual(["name"]);
    expect(paths({ ...valid, actions: [] })).toEqual(["actions"]);
    expect(paths({ ...valid, conditions: {} })).toEqual(["conditions"]);
    expect(paths({ ...valid, conditions: { from: "stripe" } })).toEqual(["conditions.from"]);
    expect(paths({ ...valid, conditions: { from: "@stripe.com, billing@shop.test" } })).toEqual([]);
    expect(paths({ ...valid, actions: [{ type: "label" }] })).toEqual(["actions.0.params.label"]);
    expect(paths({ ...valid, actions: [{ type: "archive" }, { type: "reply", params: { body: "  " } }] })).toEqual(["actions.1.params.body"]);
    expect(paths({ ...valid, actions: [{ type: "archive" }, { type: "archive" }] })).toEqual(["actions.1"]);
  });

  it("only forwards to one complete address typed in the rule", () => {
    const forward = (to?: string) => paths({ ...valid, actions: [{ type: "forward", params: to === undefined ? {} : { to } }] });
    expect(forward()).toEqual(["actions.0.params.to"]);
    expect(forward("books")).toEqual(["actions.0.params.to"]);
    expect(forward("a@b.test, c@d.test")).toEqual(["actions.0.params.to"]);
    expect(forward("books@mycompany.com")).toEqual([]);
  });

  it("refuses an action type that only a lead rule may produce", () => {
    expect(parseRule({ ...valid, actions: [{ type: "send_lead_email", params: { to: "x@y.test" } }] }).ok).toBe(false);
  });

  it("checks a lead rule's senders, template and cap, and drops its unused parts", () => {
    const lead = { name: "Leads", kind: "lead_source", conditions: { from: "ignored" }, leadSource };
    const ok = parseRule(lead);
    expect(ok.ok && ok.rule).toMatchObject({ conditions: {}, actions: [], leadSource: { trustedSenders: ["notifications@forms.example"] } });
    expect(paths({ ...lead, leadSource: null })).toEqual(["leadSource"]);
    expect(paths({ ...lead, leadSource: { ...leadSource, trustedSenders: ["typeform"] } })).toEqual(["leadSource.trustedSenders"]);
    expect(paths({ ...lead, leadSource: { ...leadSource, dailyCap: 0 } })).toEqual(["leadSource.dailyCap"]);
    expect(paths({ ...lead, leadSource: { ...leadSource, template: { subject: "Hi", body: "Call {{phone}}" } } })).toEqual(["leadSource.template.body"]);
    expect(unknownPlaceholders("{{ first_name }} {{phone}} {{phone}}")).toEqual(["phone"]);
    // A standard rule never keeps lead settings.
    const standard = parseRule({ ...valid, leadSource });
    expect(standard.ok && standard.rule.leadSource).toBeNull();
  });
});

describe("rule builder helpers", () => {
  it("round-trips a saved rule through the builder unchanged", () => {
    const saved: SavedRule = {
      name: "Vendors", enabled: false, kind: "standard", instructions: "Invoices from suppliers", matchMode: "any", trustLevel: "auto_all", continueMatching: true, threadScope: "first", keepConversation: true, answerEveryTime: true,
      conditions: { from: "@vendor.test, bills@shop.test", subject: "invoice", calendar: "invite, update", cc: "@mycompany.com", category: "Suppliers", mailType: "personal", notFrom: "spam@vendor.test", notSubject: "draft" },
      actions: [{ type: "label", params: { label: "Bills" } }, { type: "label", params: { label: "Finance" } }, { type: "move_folder", params: { folder: "Bills" }, delayMinutes: 2880, cancelIf: ["replied"] }, { type: "draft_reply", params: { guidance: "Short" } }, { type: "forward", params: { to: "books@mycompany.com", note: "About {{topic}}" } }, { type: "set_category", params: { category: "{{kind}}" }, allowed: ["Customers"] }],
      leadSource: null,
    };
    saved.actions.splice(2, 0, { type: "label", params: { label: "Clients/{{client, in short}}" }, allowed: ["Acme", "Globex"], delayMinutes: 60 });
    const result = parseRule(payloadFromDraft(draftFromRule(saved)));
    expect(result.ok && result.rule).toEqual(saved);
  });

  it("keeps a different delay on each label, and refuses a delay box left empty", () => {
    const saved: SavedRule = {
      name: "R", enabled: true, kind: "standard", instructions: null, matchMode: "all", trustLevel: "suggest", continueMatching: false, threadScope: "every", keepConversation: false, answerEveryTime: true, conditions: { subject: "x" },
      actions: [{ type: "label", params: { label: "Now" } }, { type: "label", params: { label: "Later" }, delayMinutes: 90 }, { type: "archive", delayMinutes: 1440, cancelIf: ["read"] }], leadSource: null,
    };
    const draft = draftFromRule(saved);
    const result = parseRule(payloadFromDraft(draft));
    expect(result.ok && result.rule).toEqual(saved);
    for (const delayMinutes of [Number.NaN, 0]) expect(validateDraft({ ...draft, timing: { archive: { delayMinutes, cancelIf: [] } } })).toEqual({ "action.archive": expect.stringContaining("how long to wait") });
    expect(validateDraft({ ...draft, timing: { archive: { delayMinutes: 200_000, cancelIf: [] } } })["action.archive"]).toContain("90 days");
  });

  it("keeps actions it has no control for when a rule is edited", () => {
    const saved: SavedRule = {
      name: "Team", enabled: true, kind: "standard", instructions: null, matchMode: "all", trustLevel: "auto_reversible", conditions: { from: "@team.test" },
      actions: [{ type: "archive" }, { type: "notify", params: { channelId: "ch_1" }, delayMinutes: 30 }, { type: "add_to_digest" }],
    };
    const result = parseRule(payloadFromDraft(draftFromRule(saved)));
    expect(result.ok && result.rule.actions).toEqual(expect.arrayContaining(saved.actions));
    expect(result.ok && result.rule.actions).toHaveLength(3);
  });

  it("words the actions of other features, never showing an id", () => {
    expect(describeRule({ conditions: { category: "Team" }, actions: [{ type: "notify", params: { channelId: "ch_1" }, delayMinutes: 30 }, { type: "set_category", params: { category: "Vendors" } }, { type: "add_to_digest" }, { type: "mark_spam" }] })).toMatchObject({
      when: "is from a sender in your category “Team”", then: "notify you after 30 minutes; put the sender in the category “Vendors”; add it to your digest; mark it as spam",
    });
  });

  it("keeps an action it does not offer exactly as saved, delay included", () => {
    const extra = { type: "from_a_later_version", params: { x: "1" }, delayMinutes: 30 };
    const draft = draftFromRule({ name: "R", enabled: true, kind: "standard", conditions: { subject: "x" }, matchMode: "all", trustLevel: "suggest", actions: [{ type: "archive" }, extra] });
    expect(payloadFromDraft(draft).actions).toEqual([{ type: "archive" }, extra]);
  });

  it("reads the choices of an action in either form an API answers", () => {
    expect(choicesIn({ choices: [{ value: "a", label: "A" }] })).toEqual([{ value: "a", label: "A" }]);
    expect(choicesIn({ channels: [{ id: "c1", name: "Team", kind: "slack" }] }, "channels")).toEqual([{ value: "c1", label: "Team" }]);
    expect(choicesIn({ error: "x" }, "channels")).toBeNull();
  });

  it("names a folder that was left empty", () => {
    expect(validateDraft({ ...emptyDraft(), name: "A", subject: ["x"], chosen: { move_folder: " " } })).toEqual({ "action.move_folder": expect.stringContaining("folder") });
  });

  it("refuses two places for one email, a cancel condition without a delay, and exceptions as the only condition", () => {
    const paths = (change: object) => {
      const result = parseRule({ name: "R", conditions: { subject: "x" }, actions: [{ type: "archive" }], ...change });
      return result.ok ? [] : result.issues.map((issue) => issue.path);
    };
    expect(paths({})).toEqual([]);
    expect(paths({ actions: [{ type: "archive" }, { type: "mark_spam" }] })).toEqual(["actions.1"]);
    expect(paths({ actions: [{ type: "archive", cancelIf: ["replied"] }] })).toEqual(["actions.0.cancelIf"]);
    expect(paths({ actions: [{ type: "archive", delayMinutes: 90 * 24 * 60 + 1 }] })).toEqual(["actions.0.delayMinutes"]);
    expect(paths({ conditions: { notFrom: "@a.test" } })).toEqual(["conditions"]);
  });

  it("starts a new rule asking first, and files problems under the control that causes them", () => {
    const draft = emptyDraft();
    expect(draft.trustLevel).toBe("suggest");
    expect(Object.keys(validateDraft(draft)).sort()).toEqual(["actions", "conditions", "name"]);
    expect(validateDraft({ ...draft, name: "A", subject: ["x"], chosen: { forward: "nope" } })).toEqual({ "action.forward": expect.stringContaining("address") });
  });

  it("describes a rule in plain words", () => {
    expect(describeRule({ ...valid, matchMode: "all", trustLevel: "suggest" })).toEqual({
      when: "has “receipt” or “invoice” in the subject", then: "label it “Receipts” and archive it", trust: "Ask me first",
    });
    expect(describeRule({ conditions: { from: "@a.test" }, instructions: "bills", matchMode: "any", actions: [{ type: "forward", params: { to: "b@c.test" } }] }).when)
      .toBe("is from @a.test, or the AI judges that it fits: “bills”");
    expect(describeRule({ kind: "lead_source", leadSource: { trustedSenders: ["f@forms.test"], dailyCap: 5 }, actions: [] }).then).toContain("at most 5 a day");
  });

  it("describes exceptions, delays, places and what happens to the rules below", () => {
    const text = describeRule({
      conditions: { from: "@a.test", cc: "@co.test", category: "Customers", mailType: "bulk", notFrom: "boss@a.test", notSubject: "urgent" }, matchMode: "all", continueMatching: true,
      actions: [{ type: "star" }, { type: "move_folder", params: { folder: "Bills" }, delayMinutes: 4320, cancelIf: ["replied"] }],
    });
    expect(text.when).toBe("is from @a.test, was copied to @co.test, is from a sender in your category “Customers” and is from a mailing list or sent automatically, but never when it is from boss@a.test or has “urgent” in the subject");
    expect(text.then).toBe("star it; move it to the folder “Bills” after 3 days, unless you replied to it by then");
    expect(text.also).toContain("Rules below this one are checked too");
    expect(describeRule({ instructions: "bills", conditions: { notFrom: "@a.test" } }).when).toBe("fits this description, judged by the AI: “bills”, but never when it is from @a.test");
  });

  it("has words, a trust explanation and a tier for every action a rule may use", () => {
    for (const type of OFFERED) {
      const action = { type, params: {}, delayMinutes: 60 };
      expect(actionPhrase(action)).toContain("after 1 hour");
      const [, reversible] = explainTrust({ actions: [action] });
      expect((TIER[type] === 1 ? reversible!.runs : reversible!.waits)[0], type).toContain("after 1 hour");
    }
    expect([...OFFERED].sort()).toEqual([...ACTION_TYPES].sort());
    // An action nobody has described yet still gets a readable name.
    expect(fieldFor("set_category")).toMatchObject({ label: expect.stringMatching(/category/i) });
    expect(explainTrust({ actions: [{ type: "archive" }] })[1]!.blurb).toContain("every step has an Undo");
    expect(explainTrust({ actions: [{ type: "notify" }] })[1]!.blurb).toContain("cannot be taken back");
    expect(delayNote({ actions: [{ type: "archive" }] })).toBeNull();
    expect(delayNote({ actions: [{ type: "archive", delayMinutes: 5, cancelIf: ["read"] }] })).toMatch(/starts its wait when you approve it.*does not run/);
  });

  // The trust explanation is prose about policy.ts. Check the claims it makes against the policy itself.
  it("explains trust levels the way the policy decides them", () => {
    const message: Message = { id: "m", threadId: "t", from: { email: "a@b.test" }, to: [], subject: "s", bodyText: "", receivedAt: new Date(), isOutbound: false, authPass: true };
    const actions: { type: "archive" | "reply" | "forward"; params?: Record<string, string> }[] = [{ type: "archive" as const }, { type: "reply" as const, params: { body: "Thanks" } }, { type: "forward" as const, params: { to: "books@mycompany.com" } }];
    const verdicts = (trustLevel: Rule["trustLevel"], source: "static" | "pattern" | "model", confidence = 1) => {
      const rule = { id: "r", name: "r", enabled: true, kind: "standard", conditions: {}, matchMode: "all", trustLevel, actions, position: 0 } as Rule;
      const plan = { matched: true, rule, source, reason: "", confidence, actions: [] } as Extract<Plan, { matched: true }>;
      return actions.map((action) => decideAction({ type: action.type, params: action.params ?? {}, generated: false } as PlannedAction, plan, message, { confidenceThreshold: 0.7, leadsSentToday: 0, leadAlreadyContacted: false }).verdict);
    };
    const [suggest, reversible, all] = explainTrust({ actions, instructions: "anything" });

    expect(suggest!.runs).toEqual([]);
    expect(suggest!.waits).toHaveLength(3);
    expect(verdicts("suggest", "static")).toEqual(["ask", "ask", "ask"]);

    expect(reversible!.runs).toEqual(["Archive the email"]);
    expect(reversible!.waits.slice(0, 2)).toEqual(["Send your fixed reply", "Forward the email to books@mycompany.com"]);
    expect(verdicts("auto_reversible", "static")).toEqual(["apply", "ask", "ask"]);
    expect(reversible!.waits.at(-1)).toContain("not confident");
    expect(verdicts("auto_reversible", "model", 0.5)).toEqual(["ask", "ask", "ask"]);

    expect(all!.runs).toHaveLength(3);
    expect(all!.runs.join(" ")).toContain("learned pattern (not the AI)");
    expect(verdicts("auto_all", "static")).toEqual(["apply", "apply", "apply"]);
    expect(verdicts("auto_all", "pattern")).toEqual(["apply", "apply", "apply"]);
    expect(verdicts("auto_all", "model")).toEqual(["apply", "ask", "ask"]);
  });
});
