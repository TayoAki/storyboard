import { describe, expect, it } from "vitest";
import { covers, evaluateRule, explainRules, NOT_REPORTED, planMessage, type Message, type Rule } from "../src";
import { deps, msg, rule } from "./helpers";

const file = (name: string, type = "application/octet-stream") => ({ id: name, name, type, size: 10 });
const withFiles = (...names: string[]) => msg({ attachments: names.map((name) => file(name)) });
const wants = (attachment: string, overrides: Partial<Rule> = {}) => rule({ conditions: { attachment }, ...overrides });

describe("what is attached, as a rule condition", () => {
  it.each<[string, Message, string]>([
    ["any", withFiles("a.dwg"), "match"], ["any", withFiles(), "no"], ["pdf", withFiles("Bill.PDF"), "match"], ["pdf, image", withFiles("a.png"), "match"],
    [".docx", withFiles("a.docx"), "match"], [".docx", withFiles("a.pdf"), "no"], ["pdf", withFiles("invoice.pdf.exe"), "no"],
  ])("%s", (wanted, message, expected) => expect(evaluateRule(wants(wanted), message)).toBe(expected));

  it("not reported is never a match, alone or beside others, and is explained as such", () => {
    const unknown = msg({ attachments: undefined });
    expect(evaluateRule(wants("any"), unknown)).toBe("no");
    expect(evaluateRule(wants("any", { conditions: { attachment: "any", subject: "hello" } }), unknown)).toBe("no");
    expect(evaluateRule(wants("any", { conditions: { attachment: "any", subject: "hello" }, matchMode: "any" }), unknown)).toBe("match"); // by its subject
    expect(explainRules(unknown, [wants("pdf")], [])[0]).toMatchObject({ outcome: "no", checks: [{ field: "attachment", found: NOT_REPORTED, ok: false }] });
    expect(explainRules(withFiles(), [wants("pdf")], [])[0]).toMatchObject({ checks: [{ found: "(none)" }] });
  });

  it("knows which condition covers another", () => {
    expect(covers(wants("any"), wants("pdf"))).toBe(true);
    expect(covers(wants("pdf"), wants(".pdf"))).toBe(true);
    expect(covers(wants("pdf"), wants("any"))).toBe(false);
    expect(covers(wants("pdf"), wants(".docx"))).toBe(false);
  });
});

it("files go with the rule's own draft, and without one are set aside", async () => {
  const actions: Rule["actions"] = [{ type: "attach_files", params: { files: "file_a, file_b" } }, { type: "draft_reply" }];
  const draft = { draftReply: async () => ({ body: "Hi" }) };
  const plan = await planMessage(msg(), [rule({ conditions: { subject: "hello" }, actions })], [], deps(draft));
  expect(plan.matched && plan.actions.map((action) => [action.type, action.params, action.dropped])).toEqual([["draft_reply", { body: "Hi", files: "file_a, file_b" }, undefined]]);
  const off = await planMessage(msg(), [rule({ conditions: { subject: "hello" }, actions })], [], { ...deps(), modelOff: true });
  expect(off.matched && off.actions.map((action) => [action.type, Boolean(action.dropped)])).toEqual([["draft_reply", true], ["attach_files", true]]);
});
