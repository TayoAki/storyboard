import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  addColdAllowed, applySenderAction, assignByUser, coldRuleId, coldStats, correctColdCheck, createLabRun, createSandboxStore, ensureCategories, findCategory, getColdFilter, listColdAllowed,
  listColdChecks, listOpenReplyThreads, listRules, placeColdFilter, removeColdAllowed, runUntilEmpty, setColdFilter, updateAccountSettings, type Db,
} from "@app/db";
import type { MailProvider } from "@app/mail";
import { setColdModel, type ColdModel } from "../src/features/cold-email";
import { setReplyModel } from "../src/features/reply-tracking";
import { ACCOUNT, actionsFor, addRule, decisionFor, deliver, engineFor, fakePlanner, handlersFor, mailbox, OWNER, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => void (db = await setupDb()));
afterAll(async () => { setColdModel(null); await db.close(); });

let asked: string[];
const judge = (cold: boolean, confidence = 0.95): ColdModel => async (message) => {
  asked.push(message.from.email);
  return { cold, confidence, kind: cold ? "sales" : null, reasons: [cold ? "They want to sell you leads" : "They ask about your prices"], usage: { model: "stub", tokensIn: 50, tokensOut: 5 } };
};
beforeEach(async () => { await reset(db); asked = []; setColdModel(judge(true)); });

const drain = (planner = fakePlanner(), wrap?: (p: MailProvider) => MailProvider) => runUntilEmpty(db, handlersFor(engineFor(db, planner, wrap)), { backoffSeconds: 0 });
const PITCH = "sam@pitchly.test";
const mail = (from = PITCH, extra: Partial<Parameters<typeof deliver>[1]> = {}) => deliver(db, { from, subject: "Quick question", body: "Can we get you 50 leads a month?", ...extra });
const on = (mode: "label" | "archive" | "ask" = "archive") => setColdFilter(db, ACCOUNT, { on: true, mode });
async function wrote(to: string, extra: { threadId?: string; cc?: string[] } = {}) {
  const id = `sent_${Math.random().toString(36).slice(2)}`;
  await createSandboxStore(db, ACCOUNT).insert({
    id, threadId: extra.threadId ?? `t_${id}`, kind: "sent", fromName: null, fromEmail: OWNER, toEmail: to, subject: "Hi", body: "Hello", labels: [], archived: false, isRead: true, starred: false, authPass: true, createdAt: new Date(), cc: extra.cc,
  });
}
const senderId = async (email: string) => (await db.query<{ id: string }>("select id from senders where email = $1", [email]))[0]!.id;

describe("off by default", () => {
  it("does nothing until it is turned on", async () => {
    expect(await getColdFilter(db, ACCOUNT)).toMatchObject({ on: false, exists: false });
    const id = await mail();
    await drain();
    expect(await decisionFor(db, id)).toMatchObject({ status: "no_match" });
    expect(asked).toEqual([]);
    expect((await listColdChecks(db, ACCOUNT)).total).toBe(0);
  });
});

describe("modes", () => {
  it("only labels", async () => {
    await on("label");
    const id = await mail();
    await drain();
    expect(await mailbox(db, id)).toMatchObject({ labels: ["Cold email"], archived: false });
    expect(await decisionFor(db, id)).toMatchObject({ rule_name: "Cold email", source: "model", tokens_in: 50 });
  });

  it("labels and archives", async () => {
    await on("archive");
    const id = await mail();
    await drain();
    expect(await mailbox(db, id)).toMatchObject({ labels: ["Cold email"], archived: true });
  });

  it("asks each time, and asks anyway when the model is unsure", async () => {
    await on("ask");
    const first = await mail();
    await drain();
    expect((await actionsFor(db, first)).map((a) => a.status)).toEqual(["awaiting_approval", "awaiting_approval"]);
    await on("archive");
    setColdModel(judge(true, 0.55));
    const second = await mail("kim@other.test");
    await drain();
    expect((await actionsFor(db, second)).map((a) => a.status)).toEqual(["awaiting_approval", "awaiting_approval"]);
    expect(await mailbox(db, second)).toMatchObject({ archived: false });
  });

  it("keeps the rule's place, name and wording when the mode changes, and notices other edits", async () => {
    await on("label");
    await addRule(db, { name: "Later", conditions: { subject: "zzz" }, actions: [{ type: "star" }] });
    await placeColdFilter(db, ACCOUNT, "last");
    await db.query("update rules set name = 'Strangers', instructions = 'Agencies only' where id = $1", [coldRuleId(ACCOUNT)]);
    await setColdFilter(db, ACCOUNT, { on: false });
    await setColdFilter(db, ACCOUNT, { on: true, mode: "archive" });
    expect(await getColdFilter(db, ACCOUNT)).toMatchObject({ on: true, mode: "archive", ruleName: "Strangers", place: 2, rules: 2 });
    let described: string | null = "";
    setColdModel(async (message, context, model) => { described = context.description; return judge(false)(message, context, model); });
    await mail();
    await drain();
    expect(described).toBe("Agencies only");
    await db.query(`update rules set actions = actions || '[{"type":"mark_read"}]' where id = $1`, [coldRuleId(ACCOUNT)]);
    expect((await getColdFilter(db, ACCOUNT)).mode).toBeNull();
    await setColdFilter(db, ACCOUNT, { on: true });
    expect((await listRules(db, ACCOUNT))[1]!.actions).toHaveLength(3);
  });
});

describe("its place among the rules, and the list of replies", () => {
  const QUESTIONS = { name: "Questions", instructions: "Asks me something", actions: [{ type: "label" as const, params: { label: "Needs reply" } }] };
  const expecting = async () => ({ expectsReply: true, reason: "They ask something", urgency: "normal" as const });
  beforeEach(() => setReplyModel({ expectsReply: expecting, draftFollowUp: async () => ({ body: "x" }) }));
  afterAll(() => setReplyModel(null));

  it("goes above the first rule the AI decides, and below rules with fixed conditions", async () => {
    await addRule(db, { name: "Fixed", conditions: { subject: "invoice" }, actions: [{ type: "star" }] });
    await addRule(db, QUESTIONS);
    await addRule(db, { ...QUESTIONS, name: "More questions" });
    await on("label");
    expect((await listRules(db, ACCOUNT)).map((rule) => rule.name)).toEqual(["Fixed", "Cold email", "Questions", "More questions"]);
    const id = await mail();
    await drain();
    expect(await mailbox(db, id)).toMatchObject({ labels: ["Cold email"] });
    expect(await listOpenReplyThreads(db, ACCOUNT)).toEqual([]);
  });

  it("leaves an unsure one on the list of replies, and puts back what the user says is not cold", async () => {
    await on("label");
    setColdModel(judge(true, 0.55));
    await mail("kim@other.test");
    await drain();
    expect((await listOpenReplyThreads(db, ACCOUNT)).map((thread) => thread.contact_email)).toEqual(["kim@other.test"]);
    setColdModel(judge(true));
    await mail();
    await drain();
    expect(await listOpenReplyThreads(db, ACCOUNT)).toHaveLength(1);
    const check = (await listColdChecks(db, ACCOUNT)).checks.find((entry) => entry.email === PITCH)!;
    await correctColdCheck(db, ACCOUNT, check.id, false);
    await drain();
    expect((await listOpenReplyThreads(db, ACCOUNT)).map((thread) => [thread.contact_email, thread.state])).toContainEqual([PITCH, "needs_reply"]);
  });

  it("never judges an address a lead rule trusts", async () => {
    await addRule(db, { name: "Leads", kind: "lead_source", leadSource: { trustedSenders: ["forms@site.test", "@crm.test"], template: { subject: "Hi", body: "Hello" }, dailyCap: 5 }, conditions: { subject: "zzz" }, actions: [{ type: "star" }] } as never);
    await on("archive");
    for (const from of ["forms@site.test", "ann@crm.test"]) await mail(from);
    await drain();
    expect(asked).toEqual([]);
  });
});

describe("facts come before the model", () => {
  const checkOf = async (id: string) => (await listColdChecks(db, ACCOUNT)).checks.find((check) => check.messageId === id);

  it("never judges people the user has dealt with, or list mail", async () => {
    await on();
    await wrote("ann@acme.test");
    await wrote("jo@gmail.com");
    const cases: [string, string, Partial<Parameters<typeof deliver>[1]>?][] = [
      ["ann@acme.test", "written"], ["bob@acme.test", "written"], ["jo@gmail.com", "written"], ["me2@mycompany.com", "colleague"],
      ["news@brand.test", "list", { headers: { "List-Unsubscribe": "<https://brand.test/u>" } }], ["no-reply@service.test", "automatic"],
    ];
    for (const [from, code, extra] of cases) {
      const id = await mail(from, extra);
      await drain();
      expect(await checkOf(id), from).toMatchObject({ verdict: "not_cold", decidedBy: "fixed", code });
      expect(await decisionFor(db, id)).toMatchObject({ status: "no_match" });
    }
    expect(asked).toEqual([]);
    // The same free mail service is not the same company, and a similar domain is not the same domain.
    await mail("stranger@gmail.com");
    await mail("x@notacme.test");
    await drain();
    expect(asked).toEqual(["stranger@gmail.com", "x@notacme.test"]);
  });

  it("does not take forwarding their email to somebody else for an answer", async () => {
    await on();
    const id = await mail(PITCH, { threadId: "t_pitch" });
    await wrote("colleague@partner.test", { threadId: "t_pitch" });
    await drain();
    expect(await decisionFor(db, id)).toMatchObject({ rule_name: "Cold email" });
  });

  it("never judges senders the user kept or categorised, but an AI's category does not count", async () => {
    for (const from of ["kept@a.test", "sorted@b.test", "guessed@c.test"]) await mail(from);
    await drain();
    await ensureCategories(db, ACCOUNT);
    await applySenderAction(db, ACCOUNT, [await senderId("kept@a.test")], "keep");
    const money = (await findCategory(db, ACCOUNT, "Money"))!.id;
    await assignByUser(db, ACCOUNT, [await senderId("sorted@b.test")], money);
    await db.query("insert into sender_category_assignments (sender_id, mail_account_id, category_id, source) values ($1, $2, $3, 'ai')", [await senderId("guessed@c.test"), ACCOUNT, money]);
    await on();
    for (const from of ["kept@a.test", "sorted@b.test", "guessed@c.test"]) await mail(from);
    await drain();
    expect(asked).toEqual(["guessed@c.test"]);
  });

  it("fails and retries when the mailbox cannot be searched, rather than judging anyway", async () => {
    await on();
    const id = await mail();
    let broken = 2;
    await drain(fakePlanner(), (provider) => new Proxy(provider, { get: (target, key) => {
      if (key === "listThreads" && broken-- > 0) return async () => { throw new Error("mailbox is down"); };
      const value = (target as any)[key];
      return typeof value === "function" ? value.bind(target) : value;
    } }));
    expect(asked).toEqual([PITCH]);
    expect((await mailbox(db, id))!.archived).toBe(true);
  });
});

describe("in the rule engine", () => {
  it("lets rules above it go first and stops the ones below", async () => {
    await addRule(db, { name: "Questions", conditions: { subject: "question" }, actions: [{ type: "star" }] });
    await on();
    const first = await mail();
    await drain();
    expect(await decisionFor(db, first)).toMatchObject({ rule_name: "Questions" });
    expect(asked).toEqual([]);
    await placeColdFilter(db, ACCOUNT, "first");
    const second = await mail();
    await drain();
    expect(await decisionFor(db, second)).toMatchObject({ rule_name: "Cold email" });
    expect(await mailbox(db, second)).toMatchObject({ archived: true, starred: false });
  });

  it("is used in a dry run, which records and changes nothing", async () => {
    const id = await mail();
    await drain();
    await on();
    const run = (await createLabRun(db, ACCOUNT, { kind: "recent", limit: 10 })) as { id: string };
    await drain();
    expect((await db.query("select rule_name, matched from lab_results where run_id = $1", [run.id]))[0]).toMatchObject({ rule_name: "Cold email", matched: true });
    expect((await listColdChecks(db, ACCOUNT)).total).toBe(0);
    expect(await mailbox(db, id)).toMatchObject({ archived: false, labels: [] });
  });

  it("asks no model when the budget is used; fixed rules and fixed facts still work", async () => {
    await on();
    await addRule(db, { name: "Below", conditions: { subject: "receipt" }, actions: [{ type: "star" }] });
    await updateAccountSettings(db, ACCOUNT, { dailyTokenBudget: 1000 });
    await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status, tokens_in) values ('d0', $1, 'm0', 't0', 'x@y.test', 's', 'r', 'no_match', 5000)", [ACCOUNT]);
    await wrote("ann@acme.test");
    const [stranger, known, receipt] = [await mail(), await mail("ann@acme.test"), await mail("shop@store.test", { subject: "Your receipt" })];
    await drain();
    expect(asked).toEqual([]);
    expect(await decisionFor(db, stranger)).toMatchObject({ status: "skipped", reason: expect.stringContaining("budget") });
    expect(await decisionFor(db, known)).toMatchObject({ status: "no_match" });
    expect(await decisionFor(db, receipt)).toMatchObject({ rule_name: "Below", status: "applied" });
  });

  it("does not ask again about a sender it has already judged cold", async () => {
    await on();
    await mail();
    await drain();
    const again = await mail(PITCH, { subject: "Just bumping this" });
    await drain();
    expect(asked).toEqual([PITCH]);
    expect((await mailbox(db, again))!.archived).toBe(true);
    expect((await listColdChecks(db, ACCOUNT)).checks[0]).toMatchObject({ decidedBy: "earlier", confidence: expect.closeTo(0.95, 2) });
  });
});

describe("corrections", () => {
  it("'not cold' undoes everything done to that sender's mail and never judges them again", async () => {
    await on();
    const first = await mail();
    await drain();
    const second = await mail();
    const other = await mail("kim@other.test");
    await drain();
    await on("ask");
    const waiting = await mail();
    await drain();
    const { checks } = await listColdChecks(db, ACCOUNT, { email: PITCH });
    expect(checks).toHaveLength(3);
    await correctColdCheck(db, ACCOUNT, checks.find((c) => c.messageId === first)!.id, false);
    await drain();
    for (const id of [first, second, waiting]) expect(await mailbox(db, id)).toMatchObject({ archived: false, labels: [] });
    expect((await actionsFor(db, first)).map((a) => a.status)).toEqual(["undone", "undone"]);
    expect((await actionsFor(db, waiting)).map((a) => a.status)).toEqual(["rejected", "rejected"]);
    expect(await mailbox(db, other)).toMatchObject({ archived: true });

    asked = [];
    await on();
    const next = await mail();
    await drain();
    expect(asked).toEqual([]);
    expect(await decisionFor(db, next)).toMatchObject({ status: "no_match" });
    expect(await coldStats(db, ACCOUNT)).toMatchObject({ cold: 2, wronglyCold: 1, missed: 0, accuracy: { right: 1, total: 2 } });

    // Taken off the list, they are judged like anybody else.
    const [allowed] = await listColdAllowed(db, ACCOUNT);
    expect(allowed).toMatchObject({ email: PITCH, source: "correction" });
    await removeColdAllowed(db, ACCOUNT, allowed!.id);
    await mail();
    await drain();
    expect(asked).toEqual([PITCH]);
  });

  it("waits for an action that is still running before taking it back", async () => {
    await on();
    const id = await mail();
    await drain();
    await db.query("update actions_log set status = 'executing' where type = 'archive'");
    await correctColdCheck(db, ACCOUNT, (await listColdChecks(db, ACCOUNT)).checks[0]!.id, false);
    await runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner())), { backoffSeconds: 0, limit: 1 });
    expect((await mailbox(db, id))!.archived).toBe(true);
    await db.query("update actions_log set status = 'applied' where type = 'archive'");
    await drain();
    expect(await mailbox(db, id)).toMatchObject({ archived: false, labels: [] });
  });

  it("'this was cold' leaves the email and catches the next one without a model", async () => {
    setColdModel(judge(false));
    await on();
    const missed = await mail();
    await drain();
    const [check] = (await listColdChecks(db, ACCOUNT, { view: "not_cold" })).checks;
    await correctColdCheck(db, ACCOUNT, check!.id, true);
    asked = [];
    const next = await mail();
    await drain();
    expect(asked).toEqual([]);
    expect(await mailbox(db, missed)).toMatchObject({ archived: false });
    expect(await mailbox(db, next)).toMatchObject({ archived: true });
    expect(await coldStats(db, ACCOUNT)).toMatchObject({ missed: 1, accuracy: { right: 0, total: 1 } });
  });

  it("respects an address the user added by hand", async () => {
    await on();
    await addColdAllowed(db, ACCOUNT, "Sam@Pitchly.test");
    await mail();
    await drain();
    expect(asked).toEqual([]);
  });
});
