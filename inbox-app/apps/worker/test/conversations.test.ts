import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PlannerDeps, Rule } from "@app/core";
import { conversationHistory, createLabRun, createSandboxStore, explainEmail, getAccount, listLabResults, rejectAction, requestUndo, runUntilEmpty, type Db } from "@app/db";
import type { MailProvider } from "@app/mail";
import { ACCOUNT, OWNER, actionsFor, addRule, decisionFor, deliver, engineFor, fakePlanner, handlersFor, mailbox, reset, sent, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const drain = (planner: PlannerDeps = fakePlanner(), wrap?: (p: MailProvider) => MailProvider) => runUntilEmpty(db, handlersFor(engineFor(db, planner, wrap)), { backoffSeconds: 0 });
const label = (name: string) => ({ type: "label" as const, params: { label: name } });
/** The model picks `ruleId` the first time and "no rule" from then on, as it would for a short "thanks!". */
const onlyFirst = (ruleId: string) => {
  let calls = 0;
  return fakePlanner({ classify: async () => (calls++ === 0 ? { ruleId, confidence: 0.9, reason: "Asks for a quote" } : { ruleId: null, confidence: 0.9, reason: "Small talk" }) });
};
let clock = 0;
/** One email of the conversation, arriving after all earlier ones. */
async function arrive(subject: string, options: { from?: string; thread?: string; kind?: "inbound" | "sent"; tell?: boolean; headers?: Record<string, string> } = {}) {
  const id = `sbx_${randomUUID()}`;
  const outbound = options.kind === "sent";
  await createSandboxStore(db, ACCOUNT).insert({
    id, threadId: options.thread ?? "t1", kind: options.kind ?? "inbound", fromName: null, fromEmail: outbound ? OWNER : (options.from ?? "ann@client.test"), toEmail: outbound ? "ann@client.test" : OWNER,
    subject, body: "Text", labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date(Date.now() - 3_600_000 + ++clock * 1000), headers: options.headers,
  });
  if (options.tell !== false) await db.query("insert into jobs (type, key, payload) values ('process-message', $1, $2)", [`msg:${ACCOUNT}:${id}`, JSON.stringify({ accountId: ACCOUNT, messageId: id })]);
  return id;
}
const sources = async (id: string) => db.query("select m.source, m.origin from decision_matches m join decisions d on d.id = m.decision_id where d.message_id = $1", [id]);
const statuses = async (id: string) => (await actionsFor(db, id)).map((a) => [a.type, a.status]);

describe("continuity", () => {
  it("keeps a conversation with its rule, asks the AI once, and remembers how the match began", async () => {
    await addRule(db, { id: "quotes", name: "Quotes", instructions: "Quotes", keepConversation: true, trustLevel: "auto_all", actions: [label("Quote"), { type: "forward", params: { to: "boss@mycompany.com" } }] });
    const planner = onlyFirst("quotes");
    const ids = [await arrive("A quote?")];
    await drain(planner);
    for (const subject of ["Re: A quote?", "RE: A quote?"]) {
      ids.push(await arrive(subject));
      await drain(planner);
    }
    expect(planner.calls).toEqual(["classify"]);
    expect(await Promise.all(ids.map(sources))).toEqual([[{ source: "model", origin: null }], [{ source: "thread", origin: "model" }], [{ source: "thread", origin: "model" }]]);
    for (const id of ids) expect(await statuses(id)).toEqual([["label", "applied"], ["forward", "awaiting_approval"]]);
    expect(await sent(db)).toHaveLength(0);
    // A new subject in the same conversation is judged afresh.
    const other = await arrive("Holiday photos");
    await drain(planner);
    expect(await decisionFor(db, other)).toMatchObject({ status: "no_match" });
    const history = (await conversationHistory(db, ACCOUNT, "t1"))!;
    expect(history.map((step) => step.matches[0]?.source ?? null)).toEqual(["model", "thread", "thread", null]);
    expect(await conversationHistory(db, "someone_else", "t1")).toBeNull();
  });

  it.each(["undo", "reject"] as const)("a person's %s ends it", async (how) => {
    await addRule(db, { id: "quotes", name: "Quotes", instructions: "Quotes", keepConversation: true, trustLevel: how === "reject" ? "suggest" : "auto_reversible", actions: [label("Quote")] });
    const planner = onlyFirst("quotes");
    const first = await arrive("A quote?");
    await drain(planner);
    const [action] = await actionsFor(db, first);
    expect(await (how === "undo" ? requestUndo : rejectAction)(db, action.id)).toBe(true);
    const second = await arrive("Re: A quote?"); // handled before the undo has even run
    await drain(planner);
    expect(planner.calls).toEqual(["classify", "classify"]);
    expect(await decisionFor(db, second)).toMatchObject({ status: "no_match" });
  });

  it("so does taking the label off in the user's own mail program", async () => {
    await addRule(db, { id: "quotes", name: "Quotes", instructions: "Quotes", keepConversation: true, actions: [label("Quote")] });
    const planner = onlyFirst("quotes");
    const first = await arrive("A quote?");
    await drain(planner);
    await db.query("insert into learning_items (id, mail_account_id, kind, rule_id, sender_email, exclude) values ('li', $1, 'rule', 'quotes', 'ann@client.test', true)", [ACCOUNT]);
    await db.query("insert into mailbox_changes (mail_account_id, position, message_id, thread_id, op, label, made_by, note, item_id, counts) values ($1, '1', $2, 't1', 'remove_label', 'Quote', 'user', 'x', 'li', true)", [ACCOUNT, first]);
    await arrive("Re: A quote?");
    await drain(planner);
    expect(planner.calls).toHaveLength(2);
  });

  it("an edited rule is asked about again; one that never asked for continuity always is", async () => {
    await addRule(db, { id: "quotes", name: "Quotes", instructions: "Quotes", keepConversation: true, actions: [label("Quote")] });
    const planner = onlyFirst("quotes");
    await arrive("A quote?");
    await drain(planner);
    await db.query("update rules set instructions = 'Quotes over 1,000' where id = 'quotes'");
    await arrive("Re: A quote?");
    await drain(planner);
    expect(planner.calls).toHaveLength(2);
  });
});

describe("place in the conversation", () => {
  const scoped = (threadScope: Rule["threadScope"]) => addRule(db, { name: "Scoped", conditions: { from: "@client.test" }, threadScope, actions: [label("S")] });

  it("first: only the first email, also when the app was not there for it", async () => {
    await scoped("first");
    await arrive("Hello", { tell: false });
    const second = await arrive("Re: Hello");
    const fresh = await arrive("Another", { thread: "t2" });
    await drain();
    expect(await decisionFor(db, second)).toMatchObject({ status: "no_match", held_back: [{ ruleName: "Scoped", why: "not_first" }] });
    expect((await mailbox(db, fresh))!.labels).toEqual(["S"]);
  });

  it("until_replied: stops once the user wrote, but not for an automatic reply or a rule's own", async () => {
    await scoped("until_replied");
    await arrive("Hello");
    await arrive("Automatic reply: Hello", { kind: "sent", headers: { "Auto-Submitted": "auto-replied" } });
    const afterAuto = await arrive("Re: Hello");
    await arrive("Re: Hello", { kind: "sent" });
    const afterMe = await arrive("Re: Hello");
    await drain();
    expect((await mailbox(db, afterAuto))!.labels).toEqual(["S"]);
    expect(await decisionFor(db, afterMe)).toMatchObject({ status: "no_match", reason: expect.stringContaining("once you have written") });
  });

  it("a reply the rule sent does not count as the user's; one the user approved does", async () => {
    const id = await addRule(db, { name: "Ack", conditions: { from: "@client.test" }, threadScope: "until_replied", answerEveryTime: false, trustLevel: "auto_all", actions: [label("A"), { type: "reply", params: { body: "Got it" } }] });
    await arrive("Hello");
    await drain();
    expect(await sent(db)).toHaveLength(1);
    clock += 7200; // the next email comes after the reply, which the sandbox dates now
    const second = await arrive("Re: Hello");
    await drain();
    // Still the rule's conversation, and it does not answer twice.
    expect((await actionsFor(db, second)).map((a) => [a.type, a.status, a.policy_reason])).toEqual([["label", "applied", "Reversible action"], ["reply", "skipped", "This rule already answered in this conversation"]]);
    expect(await sent(db)).toHaveLength(1);
    await db.query("update actions_log set asked = true where type = 'reply' and rule_id = $1 and status = 'applied'", [id]);
    const third = await arrive("Re: Hello");
    await drain();
    expect(await decisionFor(db, third)).toMatchObject({ status: "no_match" });
  });

  it("tries again when the mailbox cannot be read, then leaves the rule out and says so", async () => {
    await scoped("first");
    await addRule(db, { name: "Always", position: 9, conditions: { from: "@client.test" }, actions: [{ type: "star" }] });
    let reads = 0;
    const broken = (p: MailProvider): MailProvider => new Proxy(p, { get: (t, k) => (k === "getThread" ? async () => { reads++; throw new Error("down"); } : typeof (t as any)[k] === "function" ? (t as any)[k].bind(t) : (t as any)[k]) });
    const id = await arrive("Hello");
    await drain(fakePlanner(), broken);
    expect(reads).toBe(5); // once per try
    expect(await decisionFor(db, id)).toMatchObject({ rule_name: "Always", held_back: [{ ruleName: "Scoped", why: "unknown" }] });
  });

  it("reads nothing for rules that look at every email", async () => {
    await scoped(undefined);
    const noThread = (p: MailProvider): MailProvider => new Proxy(p, { get: (t, k) => (k === "getThread" ? () => { throw new Error("should not be read"); } : typeof (t as any)[k] === "function" ? (t as any)[k].bind(t) : (t as any)[k]) });
    const id = await arrive("Hello");
    await drain(fakePlanner(), noThread);
    expect((await mailbox(db, id))!.labels).toEqual(["S"]);
  });
});

describe("one answer per conversation", () => {
  it("holds when two emails are handled at the same moment", async () => {
    await addRule(db, { name: "Ack", conditions: { from: "@client.test" }, answerEveryTime: false, trustLevel: "auto_all", actions: [{ type: "reply", params: { body: "Got it" } }] });
    await Promise.all([arrive("Hello"), arrive("Re: Hello"), arrive("Re: Hello")]);
    const handlers = handlersFor(engineFor(db, fakePlanner()));
    const jobs = await db.query("update jobs set status = 'running' returning *");
    await Promise.all(jobs.map((job) => handlers["process-message"]!(job as any)));
    expect(await sent(db)).toHaveLength(1);
  });

  it("a rule from before the setting still answers every email", async () => {
    await addRule(db, { name: "Ack", conditions: { from: "@client.test" }, trustLevel: "auto_all", actions: [{ type: "reply", params: { body: "Got it" } }] });
    await arrive("Hello");
    await arrive("Re: Hello");
    await drain();
    expect(await sent(db)).toHaveLength(2);
  });
});

describe("explaining and testing", () => {
  it("the explain page says why a rule did not run on a reply", async () => {
    await addRule(db, { id: "first", name: "First only", conditions: { from: "@client.test" }, threadScope: "first", actions: [label("S")] });
    await arrive("Hello");
    const second = await arrive("Re: Hello");
    await drain();
    const explained = (await explainEmail(db, (await getAccount(db, ACCOUNT))!, second))!;
    expect(explained).toMatchObject({ place: { first: false, userTookPart: false }, heldBack: [{ ruleId: "first", why: "not_first" }] });
    expect(explained.steps[0]).toMatchObject({ outcome: "no", by: "conversation", outside: "not_first" });
  });

  it("a dry run says what the pipeline then does, conversation by conversation", async () => {
    await addRule(db, { id: "ack", name: "Ack", position: 0, conditions: { subject: "order" }, threadScope: "until_replied", answerEveryTime: false, trustLevel: "auto_all", actions: [{ type: "reply", params: { body: "Got it" } }, label("Order")], continueMatching: true });
    await addRule(db, { id: "firsts", name: "Firsts", position: 1, conditions: { from: "@client.test" }, threadScope: "first", actions: [label("New")], continueMatching: true });
    await addRule(db, { id: "ai", name: "Quotes", position: 2, instructions: "Quotes", keepConversation: true, trustLevel: "auto_all", actions: [{ type: "star" }, { type: "forward", params: { to: "boss@mycompany.com" } }] });
    await addRule(db, { id: "invites", name: "Invites", position: 3, conditions: { calendar: "invite" }, actions: [label("Calendar")] });
    const mail = [
      await arrive("My order", { thread: "a", tell: false }), await arrive("Lunch", { thread: "b", tell: false }), await arrive("Re: My order", { thread: "a", tell: false }),
      await arrive("Re: Lunch", { thread: "b", tell: false }), await arrive("Party", { thread: "c", from: "x@else.test", tell: false, headers: { "Content-Type": "text/calendar; method=REQUEST" } }),
    ];
    await arrive("Re: My order", { thread: "a", kind: "sent", tell: false });
    mail.push(await arrive("Re: My order", { thread: "a", tell: false }));
    // The answer depends on the email only, so both runs see the same model.
    const model = () => fakePlanner({ classify: async (message) => (message.subject === "Lunch" ? { ruleId: "ai", confidence: 0.9, reason: "Quote" } : { ruleId: null, confidence: 0.9, reason: "No" }) });
    const run = (await createLabRun(db, ACCOUNT, { kind: "recent", limit: 50 })) as { id: string };
    await drain(model());
    const results = await listLabResults(db, run.id);
    expect(results.map((r) => r.messageId)).toEqual(mail);
    expect(results.filter((r) => r.error)).toEqual([]);

    // One at a time: a rule's own reply is dated now, after all of these.
    for (const id of mail) {
      await db.query("insert into jobs (type, key, payload) values ('process-message', $1, $2)", [`msg:${ACCOUNT}:${id}`, JSON.stringify({ accountId: ACCOUNT, messageId: id })]);
      await drain(model());
    }
    for (const result of results) {
      const decision = await decisionFor(db, result.messageId!);
      const matches = await db.query("select m.rule_id, m.source, m.origin, m.reason from decision_matches m where m.decision_id = $1 order by m.position", [decision.id]);
      expect(result.matches.map((m) => [m.ruleId, m.source, m.origin ?? null, m.reason]), result.subject).toEqual(matches.map((m) => [m.rule_id, m.source, m.origin, m.reason]));
      expect(result.heldBack ?? []).toEqual(decision.held_back ?? []);
      const did = (await actionsFor(db, result.messageId!)).map((a) => [a.type, a.status === "awaiting_approval" ? "ask" : a.status === "skipped" ? "skip" : "apply", a.policy_reason]);
      expect(result.actions.map((a) => [a.type, a.verdict, a.reason])).toEqual(did);
    }
    expect(results.map((r) => r.matches.map((m) => `${m.ruleId}:${m.source}`))).toEqual([
      ["ack:static", "firsts:static"], ["firsts:static", "ai:model"], ["ack:static"], ["ai:thread"], ["invites:static"], [],
    ]);
  });
});
