import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { decideAction, type FilledField, type Message, type Plan, type PlannedAction, type Rule } from "@app/core";
import { ensureCategories, getRule, listRuleVersions, type Db } from "@app/db";
import { POST as bulk } from "@/app/api/approvals/bulk/route";
import { PUT as limit } from "@/app/api/rules/fields/route";
import { PUT as replace } from "@/app/api/rules/[id]/route";
import { POST as create } from "@/app/api/rules/route";
import { changedSettings } from "@/components/rules/history";
import { describeRule, ruleLines } from "@/components/rules/summary";
import { explainTrust } from "@/components/rules/trust";
import { matchedBy } from "@/lib/labels";
import { parseRule } from "@/lib/rule-schema";
import { ACCOUNT, addAction, addRule, call, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const base = { name: "R", conditions: { subject: "x" } };
const issues = (action: object) => {
  const result = parseRule({ ...base, actions: [action] });
  return result.ok ? [] : result.issues.map((issue) => [issue.path.replace("actions.0.params.", ""), issue.message]);
};

describe("what a rule may ask the AI to fill in", () => {
  it.each<[string, object, string]>([
    ["a recipient", { type: "forward", params: { to: "{{the address}}" } }, "never choose who"],
    ["part of a recipient", { type: "forward", params: { to: "books@{{their domain}}.test" } }, "never choose who"],
    ["the text of a reply", { type: "reply", params: { body: "Hi {{name}}" } }, "never write text"],
    ["a channel", { type: "notify", params: { channelId: "{{channel}}" } }, "never choose a channel"],
    ["two parts in a label", { type: "label", params: { label: "{{a}} {{b}}" } }, "one {{ }} part"],
    ["an empty part", { type: "label", params: { label: "{{ }}" } }, "what the AI should write"],
    ["half a part", { type: "label", params: { label: "{{client" } }, "One of them is missing"],
    ["words around a category", { type: "set_category", params: { category: "My {{kind}}" } }, "one of your own"],
    ["a list with a link", { type: "label", params: { label: "{{a}}" }, allowed: ["https://x.test"] }, "cannot be used"],
  ])("refuses %s", (_what, action, message) => {
    expect(issues(action).map(([, text]) => text).join(" ")).toContain(message);
  });

  it("accepts the five fields, keeps a list only where it means something, and still checks fixed text", () => {
    const result = parseRule({ ...base, actions: [
      { type: "label", params: { label: "Clients/{{the client}}" }, allowed: ["Acme", "Acme"] }, { type: "label", params: { label: "Fixed" }, allowed: ["Acme"] }, { type: "move_folder", params: { folder: "{{project}}" } },
      { type: "set_category", params: { category: "{{kind}}" } }, { type: "forward", params: { to: "books@co.test", note: "About {{topic}} and {{sum}}" } }, { type: "draft_reply", params: { guidance: "Answer {{question}}" } },
    ] });
    expect(result.ok && result.rule.actions.map((action) => action.allowed)).toEqual([["Acme"], undefined, undefined, undefined, undefined, undefined]);
    expect(issues({ type: "label", params: { label: "x".repeat(61) } })).toHaveLength(1);
  });
});

describe("conversation settings", () => {
  it("a new rule starts with the careful ones; an older rule keeps its own when a caller does not mention them", async () => {
    const made = await call(create, { body: { ...base, actions: [{ type: "archive" }] } });
    expect(await getRule(db, ACCOUNT, made.json.id)).toMatchObject({ threadScope: "until_replied", keepConversation: true, answerEveryTime: false });
    const old = await addRule(db, ACCOUNT, "Old");
    expect((await call(replace, { method: "PUT", params: { id: old }, body: { ...base, name: "Old", actions: [{ type: "star" }] } })).status).toBe(200);
    expect(await getRule(db, ACCOUNT, old)).toMatchObject({ actions: [{ type: "star" }], threadScope: "every", keepConversation: false, answerEveryTime: true });
    await call(replace, { method: "PUT", params: { id: old }, body: { ...base, name: "Old", actions: [{ type: "star" }], threadScope: "first" } });
    const [after, before] = await listRuleVersions(db, ACCOUNT, old);
    expect(changedSettings(before!.rule, after!.rule)).toEqual(["Emails of a conversation"]);
  });

  it("a lead rule always takes notifications one by one", () => {
    const lead = parseRule({ name: "L", kind: "lead_source", threadScope: "first", leadSource: { trustedSenders: ["f@forms.test"], template: { subject: "s", body: "b" }, dailyCap: 5 } });
    expect(lead.ok && lead.rule).toMatchObject({ threadScope: "every", keepConversation: false, answerEveryTime: true });
  });

  it("are said in words, and only when they matter", () => {
    const rule = { conditions: { calendar: "invite, cancellation" }, instructions: "Quotes", threadScope: "until_replied" as const, keepConversation: true, answerEveryTime: false, actions: [{ type: "reply", params: { body: "Hi" } }] };
    expect(describeRule(rule).conversation).toMatch(/^Stops looking.*stay with this rule.*once per conversation$/s);
    expect(describeRule(rule).when).toContain("a calendar invitation or a cancelled meeting");
    expect(describeRule({ ...rule, threadScope: "every", keepConversation: false, answerEveryTime: true }).conversation).toBeUndefined();
    expect(ruleLines(rule)).toContain("Replies and drafts: once per conversation");
    expect(matchedBy({ source: "thread", origin: "model", confidence: 0.82 })).toBe("the same conversation, first chosen by the AI, 82% sure");
    expect(matchedBy({ source: "thread", origin: "static", confidence: 1 })).toBe("the same conversation, first chosen by a fixed condition");
  });
});

it("the trust explanation says what policy does with a forward the AI wrote part of, and with a kept conversation", () => {
  const message: Message = { id: "m", threadId: "t", from: { email: "a@b.test" }, to: [], subject: "s", bodyText: "", receivedAt: new Date(), isOutbound: false, authPass: true };
  const filled: FilledField[] = [{ param: "note", kind: "note", template: "{{x}}", parts: [{ instruction: "x", value: "y" }], result: "y" }];
  const verdict = (source: "static" | "thread", withNote: boolean) => {
    const rule = { id: "r", name: "r", enabled: true, kind: "standard", conditions: {}, matchMode: "all", trustLevel: "auto_all", actions: [], position: 0 } as Rule;
    const plan = { matched: true, rule, source, ...(source === "thread" ? { origin: "static" } : {}), reason: "", confidence: 1, actions: [] } as Extract<Plan, { matched: true }>;
    const action: PlannedAction = { type: "forward", params: { to: "b@c.test" }, generated: withNote, ...(withNote ? { filled } : {}) };
    return decideAction(action, plan, message, { confidenceThreshold: 0.7, leadsSentToday: 0, leadAlreadyContacted: false }).verdict;
  };
  const all = (note?: string) => explainTrust({ actions: [{ type: "forward", params: { to: "b@c.test", ...(note ? { note } : {}) } }] })[2]!;
  expect(verdict("static", false)).toBe("apply");
  expect(all().runs).toHaveLength(1);
  expect(verdict("static", true)).toBe("ask");
  expect(all("{{x}}").runs).toEqual([]);
  expect(all("{{x}}").waits[0]).toContain("always, because the AI writes part of it");
  expect(verdict("thread", false)).toBe("ask");
  expect(all().waits[0]).toContain("carried on from earlier in the conversation");
});

describe("PUT /api/rules/fields", () => {
  const action = { type: "label", params: { label: "Clients/{{client}}" } };
  const body = (ruleId: string, allowed: string[]) => ({ ruleId, type: "label", param: "label", template: action.params.label, allowed });

  it("limits a field, lifts the limit, and leaves the rest of the rule alone", async () => {
    const id = await addRule(db, ACCOUNT, "R", { actions: [{ type: "archive", delayMinutes: 60 }, action] });
    expect((await call(limit, { method: "PUT", body: body(id, ["Acme", "Globex"]) })).status).toBe(200);
    expect(await getRule(db, ACCOUNT, id)).toMatchObject({ actions: [{ type: "archive", delayMinutes: 60 }, { ...action, allowed: ["Acme", "Globex"] }], threadScope: "every" });
    expect((await call(limit, { method: "PUT", body: body(id, []) })).status).toBe(200);
    expect((await getRule(db, ACCOUNT, id))!.actions[1]).toEqual(action);
  });

  it("refuses a bad body or value, a field that is gone, and another person's rule", async () => {
    const id = await addRule(db, ACCOUNT, "R", { actions: [action] });
    expect((await call(limit, { method: "PUT", body: { ruleId: id } })).status).toBe(400);
    expect((await call(limit, { method: "PUT", body: body(id, ["www.evil.test"]) })).status).toBe(400);
    expect((await call(limit, { method: "PUT", body: { ...body(id, ["Acme"]), template: "{{old}}" } })).status).toBe(409);
    const missing = await call(limit, { method: "PUT", body: body("rule_none", ["Acme"]) });
    const theirs = await call(limit, { as: "other", method: "PUT", body: body(id, ["Acme"]) });
    expect([theirs.status, theirs.text]).toEqual([missing.status, missing.text]);
    expect(theirs.status).toBe(404);
    expect((await getRule(db, ACCOUNT, id))!.actions).toEqual([action]);
  });
});

describe("approving with a changed value", () => {
  it("takes a value within the limits, refuses one outside them, and never touches the recipient", async () => {
    await ensureCategories(db, ACCOUNT);
    const waiting = await addAction(db, ACCOUNT, { type: "forward", tier: 2, params: { to: "books@co.test", note: "About x" } });
    const field: FilledField = { param: "note", kind: "note", template: "About {{topic}}", parts: [{ instruction: "topic", value: "x" }], result: "About x" };
    await db.query("update actions_log set filled = $2 where id = $1", [waiting.actionId, JSON.stringify([field])]);
    const category = await addAction(db, ACCOUNT, { type: "set_category", params: { category: "Customers" } });
    await db.query("update actions_log set filled = $2 where id = $1", [category.actionId, JSON.stringify([{ ...field, param: "category", kind: "category", template: "{{k}}", result: "Customers" }])]);
    const send = (id: string, edited: object) => call(bulk, { body: { items: [{ id, decision: "approve", edited }] } });
    expect((await send(category.actionId, { value: "VIP" })).json).toMatchObject({ ok: false, results: [{ outcome: "invalid_edit" }] });
    expect((await send(waiting.actionId, { value: "Please file", to: "thief@evil.test" })).json).toMatchObject({ ok: true });
    const [row] = await db.query("select params, status from actions_log where id = $1", [waiting.actionId]);
    expect(row).toEqual({ params: { to: "books@co.test", note: "Please file" }, status: "pending" });
  });
});

describe("attachments in a rule", () => {
  const conditions = (attachment: string) => parseRule({ ...base, conditions: { attachment }, actions: [{ type: "archive" }] });
  it("takes kinds of file and extensions, and says them in words", () => {
    const result = conditions("PDF, .DOCX");
    expect(result.ok && result.rule.conditions).toEqual({ attachment: "pdf, .docx" });
    expect(describeRule({ conditions: { attachment: "pdf, .docx" } }).when).toBe("has a PDF or a .docx file attached");
    for (const bad of ["docx", "word", "*.pdf"]) expect(conditions(bad).ok, bad).toBe(false);
  });

  it("takes the user's files only beside a draft, at most five, and never from the AI", () => {
    const draft = { type: "draft_reply" };
    const files = (value: string) => ({ type: "attach_files", params: { files: value } });
    const ok = (...actions: object[]) => parseRule({ ...base, actions }).ok;
    expect(ok(draft, files("file_a, file_b"))).toBe(true);
    expect(ok(files("file_a"))).toBe(false);
    expect(ok({ type: "reply", params: { body: "x" } }, files("file_a"))).toBe(false);
    expect(ok(draft, files(""))).toBe(false);
    expect(ok(draft, files("price-list.pdf"))).toBe(false);
    expect(ok(draft, files("{{the file they ask for}}"))).toBe(false);
    expect(ok(draft, files("file_1,file_2,file_3,file_4,file_5,file_6"))).toBe(false);
    expect(ok(draft, { ...files("file_a"), delayMinutes: 5 })).toBe(false);
  });

  it("names files in the history, and lists only the signed-in person's as choices", async () => {
    const { addLibraryFile } = await import("@app/db");
    const { GET } = await import("@/app/api/rules/choices/files/route");
    const made = await addLibraryFile(db, { accountId: ACCOUNT, name: "prices.pdf", type: "application/pdf", content: Buffer.from("x") });
    const id = made.ok ? made.id : "";
    const rule = { actions: [{ type: "draft_reply" }, { type: "attach_files", params: { files: `${id}, file_gone` } }] };
    expect(ruleLines(rule, { [id]: "prices.pdf" })).toContain("prices.pdf, a deleted file");
    expect((await call(GET, {})).json).toEqual({ choices: [{ value: id, label: "prices.pdf (1 bytes)" }] });
    expect((await call(GET, { as: "other" })).json).toEqual({ choices: [] });
    expect((await call(GET, { as: "nobody" })).status).toBe(401);
  });
});
