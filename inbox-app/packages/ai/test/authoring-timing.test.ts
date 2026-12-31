import { keepUnmentioned } from "@app/core";
import { describe, expect, it } from "vitest";
import { chatReply, draftRule, parseDelay, RULE_FORMAT, toRawRule, type LlmConfig, type RuleDraft } from "../src";

/** A model endpoint that answers with fixed content and records what it was sent. */
function stub(reply: unknown) {
  const calls: { system: string; user: string }[] = [];
  const fetchImpl = (async (_url: any, init: any) => {
    const body = JSON.parse(init.body);
    calls.push({ system: body.messages[0].content, user: body.messages[1].content });
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  }) as typeof fetch;
  return { config: { baseUrl: "http://model.test/v1", apiKey: "k", fetchImpl } satisfies LlmConfig, calls };
}
const answer = {
  about_email: true, name: "Newsletters", kind: "standard", from: ["@news.test"], to: [], subject_words: [], body_words: [], match_mode: "all", instructions: null,
  actions: [{ type: "archive" }], lead: null, trust_level: "auto_reversible", explanation: "x", unsure: [],
};
const draft = (reply: object, request: string, extra = {}) => draftRule(stub({ ...answer, ...reply }).config, { model: "m", request, ...extra }).then((result) => result.proposal);

describe("drafting exceptions, delays and the newer conditions", () => {
  it("turns them into the rule's own fields", async () => {
    const { rule } = await draft(
      {
        not_from: ["boss@co.test"], not_subject_words: ["urgent", "overdue"], cc: ["@co.test"], sender_category: ["Suppliers"], mail_type: "bulk", also_check_rules_below: true,
        actions: [{ type: "label", label: "News" }, { type: "move_folder", folder: "Reading", delay: "3 days", unless: ["replied", "Starred", "deleted"] }],
      },
      "Newsletters from @news.test, but not from boss@co.test ...",
    );
    expect(rule).toMatchObject({
      conditions: { from: "@news.test", notFrom: "boss@co.test", notSubject: "urgent, overdue", cc: "@co.test", category: "Suppliers", mailType: "bulk" }, continueMatching: true,
      actions: [{ type: "label", params: { label: "News" } }, { type: "move_folder", params: { folder: "Reading" }, delayMinutes: 4320, cancelIf: ["replied", "starred"] }],
    });
  });

  it("reads delays in plain units and never guesses one", async () => {
    expect(["30 minutes", "an hour", "2 days", "1 week", "1.5 hours", "45"].map(parseDelay)).toEqual([30, 60, 2880, 10080, 90, 45]);
    expect(["soon", "", "-1 day", "tomorrow"].map(parseDelay)).toEqual([null, null, null, null]);
    const unread = await draft({ actions: [{ type: "archive", delay: "next Tuesday" }] }, "Archive @news.test next Tuesday");
    expect(unread.rule.actions).toEqual([{ type: "archive" }]);
    expect(unread.unsure.join(" ")).toContain("could not read the wait “next Tuesday”");
    const long = await draft({ actions: [{ type: "archive", delay: "200 days" }] }, "Archive @news.test after 200 days");
    expect(long.rule.actions[0]!.delayMinutes).toBe(90 * 1440);
    expect(long.unsure.join(" ")).toContain("longest wait is 90 days");
  });

  it("says when it had to leave out an exception it could not use", async () => {
    const { rule, unsure } = await draft({ not_from: ["my boss"] }, "Archive @news.test except from my boss");
    expect(rule.conditions).toEqual({ from: "@news.test" });
    expect(unsure.join(" ")).toContain("“my boss”");
    expect((await draft({ not_from: ["@boss.test"] }, "Archive @news.test except my boss")).unsure).toEqual(["I guessed the exception @boss.test. Check it against a real email."]);
  });

  it("drops an exception that is nowhere in the user's words", async () => {
    expect((await draft({ not_from: ["@mailinglist.test"] }, "Archive @news.test, not mailing lists")).rule.conditions).toEqual({ from: "@news.test" });
  });

  it("refuses a rule that has only an exception", async () => {
    await expect(draft({ from: [], not_from: ["a@b.test"] }, "Archive newsletters, not a@b.test")).rejects.toMatchObject({ kind: "cannot_draft" });
  });

  it("puts an email in one place only, and flags spam nobody asked for", async () => {
    const both = await draft({ actions: [{ type: "archive" }, { type: "move_folder", folder: "Reading" }] }, "File @news.test in Reading");
    expect(both.rule.actions).toEqual([{ type: "move_folder", params: { folder: "Reading" } }]);
    expect((await draft({ actions: [{ type: "mark_spam" }] }, "Get rid of @news.test")).unsure.join(" ")).toContain("marks the emails as spam");
    expect((await draft({ actions: [{ type: "mark_spam" }] }, "Mark @news.test as spam")).unsure).toEqual([]);
    expect((await draft({ subject_words: ["crypto", "blockchain"], actions: [{ type: "mark_spam" }] }, "Mark crypto mail from @news.test as spam")).unsure.join(" ")).toContain("“blockchain” myself");
    expect((await draft({ actions: [{ type: "move_folder" }] }, "Move @news.test")).unsure.join(" ")).toContain("Add the name of the folder");
  });

  it("keeps every safety rule for a delayed forward", async () => {
    const quiet = await draft({ actions: [{ type: "forward", to: "x@evil.test", delay: "1 day" }], trust_level: "auto_all" }, "Forward @news.test to my colleague after a day");
    expect(quiet.rule).toMatchObject({ trustLevel: "auto_reversible", actions: [{ type: "forward", params: { to: "" }, delayMinutes: 1440 }] });
  });

  it("on a second try keeps what the new answer left out, and drops what it removed", async () => {
    const previous: RuleDraft = {
      name: "Newsletters", enabled: true, kind: "standard", instructions: null, matchMode: "all", trustLevel: "suggest", leadSource: null, continueMatching: true,
      conditions: { from: "@news.test", notSubject: "urgent" }, actions: [{ type: "archive", delayMinutes: 2880, cancelIf: ["read"] }],
    };
    const { config, calls } = stub(answer);
    const kept = (await draftRule(config, { model: "m", request: "Archive newsletters", previous, feedback: "Call it something else" })).proposal.rule;
    expect(calls[0]!.user).toContain('"delay":"2 days","unless":["read"]');
    expect(kept).toMatchObject({ continueMatching: true, conditions: { notSubject: "urgent" }, actions: [{ type: "archive", delayMinutes: 2880, cancelIf: ["read"] }] });
    const removed = await draft({ not_subject_words: [], also_check_rules_below: false, actions: [{ type: "archive", delay: null }] }, "Archive newsletters", { previous, feedback: "No exception and no waiting" });
    expect(removed.rule.conditions).toEqual({ from: "@news.test" });
    expect(removed.rule.actions).toEqual([{ type: "archive" }]);
    expect(removed.rule.continueMatching).toBeFalsy();
  });
});

describe("changing a rule from the chat", () => {
  const rule: RuleDraft = {
    name: "News", enabled: false, kind: "standard", instructions: null, matchMode: "all", trustLevel: "auto_reversible", leadSource: null, continueMatching: true,
    conditions: { from: "@news.test", notFrom: "boss@co.test", mailType: "bulk" }, actions: [{ type: "archive", delayMinutes: 60 }, { type: "notify", params: { channelId: "c1" } }],
  };

  it("shows the model every setting, and names the actions it cannot write without showing their values", () => {
    expect(toRawRule(rule)).toMatchObject({ not_from: ["boss@co.test"], mail_type: "bulk", also_check_rules_below: true, actions: [{ type: "archive", delay: "1 hour" }], kept_actions: ["notify"] });
    expect(JSON.stringify(toRawRule(rule))).not.toContain("c1");
    for (const key of ["not_from", "not_subject_words", "cc", "sender_category", "mail_type", "also_check_rules_below", "delay", "unless", "move_folder", "mark_spam"]) expect(RULE_FORMAT).toContain(`"${key}"`);
  });

  it("passes on what the answer did not mention, so a one-word change loses nothing", async () => {
    const { config } = stub({ reply: "ok", proposals: [{ type: "adjust_rule", rule_ref: "R1", rule: { ...answer, name: "Reading" } }] });
    const { proposals } = await chatReply(config, { model: "m", history: [{ role: "user", content: "Rename News to Reading" }], rules: [{ ref: "R1", id: "r1", rule }], facts: [] });
    const [change] = proposals;
    if (change?.kind !== "adjust_rule") throw new Error("expected a change");
    expect(keepUnmentioned(rule, change.proposal.rule, change.proposal.unmentioned!)).toEqual({ ...rule, name: "Reading" });
  });
});
