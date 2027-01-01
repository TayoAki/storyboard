import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PlannerDeps } from "@app/core";
import {
  createLabRun, createSandboxStore, deleteLabRun, getLabRun, ingestMessageEvent, labBackfillState, labRuleTotals, listLabResults,
  listLabRuns, requestLabBackfill, runUntilEmpty, type Db, type LabResult, type LabRun,
} from "@app/db";
import { MemorySandboxStore, SandboxMailProvider, type MailProvider } from "@app/mail";
import { readOnly } from "../src/features/dry-run";
import { ACCOUNT, addRule, engineFor, fakePlanner, handlersFor, OWNER, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

type Email = { id: string; from: string; subject: string; body: string; authPass?: boolean };
let clock = 0;

/** Put mail in the mailbox without telling the app: mail that arrived before the rules existed. */
async function arrive(email: Email) {
  await createSandboxStore(db, ACCOUNT).insert({
    id: email.id, threadId: `t_${email.id}`, kind: "inbound", fromName: null, fromEmail: email.from, toEmail: OWNER, subject: email.subject,
    body: email.body, labels: [], archived: false, isRead: false, starred: false, authPass: email.authPass ?? true,
    createdAt: new Date(Date.UTC(2026, 11, 1, 9, 0, clock++)),
  });
}
const push = (id: string) => ingestMessageEvent(db, { accountId: ACCOUNT, provider: "sandbox", eventId: `evt_${id}`, messageId: id, payload: {} });

const WRITES = ["addLabel", "archive", "markRead", "star", "createDraft", "send", "reply", "forward", "applyInverse"];
/** A provider that fails the test the moment anything tries to change the mailbox. */
function noWrites(log: string[]) {
  return (provider: MailProvider): MailProvider =>
    new Proxy(provider, {
      get(target, prop) {
        if (WRITES.includes(String(prop))) return async () => { log.push(String(prop)); throw new Error(`dry run tried to ${String(prop)}`); };
        const value = (target as any)[prop];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
}

const drain = (planner: PlannerDeps = fakePlanner(), wrap?: (p: MailProvider) => MailProvider) =>
  runUntilEmpty(db, handlersFor(engineFor(db, planner, wrap)), { backoffSeconds: 0 });

async function dryRun(input: Parameters<typeof createLabRun>[2], planner?: PlannerDeps, wrap?: (p: MailProvider) => MailProvider): Promise<{ run: LabRun; results: LabResult[] }> {
  const created = await createLabRun(db, ACCOUNT, input);
  if ("error" in created) throw new Error(created.error);
  await drain(planner, wrap);
  const run = (await getLabRun(db, ACCOUNT, created.id))!;
  return { run, results: await listLabResults(db, run.id) };
}

const snapshot = async () => ({
  mailbox: await db.query("select * from sandbox_messages order by id"),
  decisions: await db.query("select * from decisions order by id"),
  actions: await db.query("select * from actions_log order by id"),
  leads: await db.query("select * from leads_contacted order by email"),
  events: await db.query("select * from inbound_events order by id"),
  otherJobs: await db.query("select * from jobs where type <> 'lab-dry-run' order by id"),
  rules: await db.query("select * from rules order by id"),
});

const LEAD = (name: string, email: string) => `New lead\nName: ${name}\nEmail: ${email}\nCompany: Acme`;

/** One rule of every kind the policy treats differently. */
async function allKindsOfRules() {
  await addRule(db, { name: "Receipts", position: 0, conditions: { subject: "receipt" }, actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }] });
  await addRule(db, {
    name: "Website leads", position: 1, kind: "lead_source", trustLevel: "auto_all", instructions: "A possible customer asking to buy",
    actions: [{ type: "label", params: { label: "Lead" } }],
    leadSource: { trustedSenders: ["notifications@forms.example"], template: { subject: "Thanks, {{first_name}}", body: "Hi {{first_name}}, thanks for getting in touch." }, dailyCap: 20 },
  });
  await addRule(db, { name: "Send to accountant", position: 2, trustLevel: "auto_all", conditions: { from: "@taxes.test" }, actions: [{ type: "forward", params: { to: "books@accountant.test" } }] });
  await addRule(db, { name: "Auto reply", position: 3, trustLevel: "auto_all", conditions: { subject: "office hours" }, actions: [{ type: "reply", params: { body: "We are open 9 to 5." } }] });
  await addRule(db, { name: "Careful", position: 4, trustLevel: "suggest", conditions: { subject: "contract" }, actions: [{ type: "star" }] });
  const newsletters = await addRule(db, { name: "Newsletters", position: 5, instructions: "Newsletters and promotions", actions: [{ type: "mark_read" }, { type: "draft_reply", params: { guidance: "decline politely" } }] });
  return { newsletters };
}

const EMAILS: Email[] = [
  { id: "m_receipt", from: "billing@shop.test", subject: "Your receipt 88", body: "Total 12.00" },
  { id: "m_lead", from: "notifications@forms.example", subject: "New form submission", body: LEAD("Dana Reyes", "dana@acme.test") },
  { id: "m_lead_again", from: "notifications@forms.example", subject: "New form submission", body: LEAD("Dana Reyes", "dana@acme.test") },
  { id: "m_lead_spoofed", from: "notifications@forms.example", subject: "New form submission", body: LEAD("Sam Fake", "victim@else.test"), authPass: false },
  { id: "m_forward", from: "clerk@taxes.test", subject: "Statement", body: "Attached." },
  { id: "m_reply", from: "visitor@town.test", subject: "Office hours?", body: "When are you open?" },
  { id: "m_reply_spoofed", from: "visitor@town.test", subject: "Office hours?", body: "When are you open?", authPass: false },
  { id: "m_suggest", from: "legal@firm.test", subject: "Contract draft", body: "Please review." },
  { id: "m_news_sure", from: "news@brand.test", subject: "Spring sale", body: "Everything must go" },
  { id: "m_news_unsure", from: "hello@maybe.test", subject: "A note", body: "Thought you might like this" },
  { id: "m_nothing", from: "friend@x.test", subject: "Lunch?", body: "Noon?" },
];

/** A stub model with fixed answers and fixed token counts, so both runs see the same thing. */
function stubModel(newsletters: string) {
  return fakePlanner({
    classify: async (message) => {
      const usage = { model: "stub", tokensIn: 100, tokensOut: 10 };
      if (message.id === "m_news_sure") return { ruleId: newsletters, confidence: 0.95, reason: "Promotional wording", usage };
      if (message.id === "m_news_unsure") return { ruleId: newsletters, confidence: 0.4, reason: "Might be a promotion", usage };
      return { ruleId: null, confidence: 0.2, reason: "Looks personal", usage };
    },
    draftReply: async () => ({ body: "No thank you.", usage: { model: "stub", tokensIn: 50, tokensOut: 20 } }),
  });
}

describe("dry run", () => {
  it("changes nothing: no mailbox write, no decision, action, lead or job", async () => {
    const { newsletters } = await allKindsOfRules();
    for (const email of EMAILS) await arrive(email);
    const before = await snapshot();
    const writes: string[] = [];

    const { run, results } = await dryRun({ kind: "recent", limit: 50 }, stubModel(newsletters), noWrites(writes));

    expect(run.status).toBe("done");
    expect(results).toHaveLength(EMAILS.length);
    expect(results.filter((r) => r.error)).toEqual([]);
    expect(results.some((r) => r.actions.some((a) => a.type === "send_lead_email" && a.verdict === "apply"))).toBe(true);
    expect(writes).toEqual([]);
    expect(await snapshot()).toEqual(before);
  });

  it("can only reach the read methods of a provider that it needs", () => {
    const narrowed = readOnly(new SandboxMailProvider(new MemorySandboxStore(), OWNER));
    expect(Object.keys(narrowed).sort()).toEqual(["getMessage", "getThread", "listLabels", "listRecentMessageIds"]);
  });

  it("predicts exactly what the real pipeline then does with the same emails", async () => {
    const { newsletters } = await allKindsOfRules();
    for (const email of EMAILS) await arrive(email);

    const { run, results } = await dryRun({ kind: "recent", limit: 50 }, stubModel(newsletters));
    expect(results.map((r) => r.messageId)).toEqual(EMAILS.map((e) => e.id)); // oldest first

    // The lead email, the forward and the fixed reply would go out without asking.
    expect(await labBackfillState(db, ACCOUNT, run)).toMatchObject({ eligible: 10, eligibleNeedingApproval: 4, eligibleSendingAlone: 3, eligibleTokens: 360 });

    for (const email of EMAILS) await push(email.id);
    await drain(stubModel(newsletters));

    const STATUS = { apply: "applied", ask: "awaiting_approval", skip: "skipped" } as const;
    for (const result of results) {
      const decision = (await db.query("select * from decisions where message_id = $1", [result.messageId]))[0];
      const actions = await db.query("select * from actions_log where decision_id = $1 order by position", [decision.id]);
      expect({ rule: decision.rule_name, source: decision.source, reason: decision.reason, confidence: decision.confidence, tokensIn: decision.tokens_in, tokensOut: decision.tokens_out }, result.messageId!)
        .toEqual({ rule: result.ruleName, source: result.source, reason: result.reason, confidence: result.confidence, tokensIn: result.tokensIn, tokensOut: result.tokensOut });
      expect(decision.status === "no_match", result.messageId!).toBe(!result.matched);
      expect(actions.map((a) => ({ type: a.type, tier: a.tier, params: a.params, status: a.status, reason: a.policy_reason })), result.messageId!)
        .toEqual(result.actions.map((a) => ({ type: a.type, tier: a.tier, params: a.params, status: STATUS[a.verdict], reason: a.reason })));
    }

    // Spot checks, so the comparison above cannot pass by both sides being empty.
    const by = (id: string) => results.find((r) => r.messageId === id)!;
    expect(by("m_receipt").actions.map((a) => a.verdict)).toEqual(["apply", "apply"]);
    expect(by("m_lead").actions[0]).toMatchObject({ type: "send_lead_email", verdict: "apply", params: { to: "dana@acme.test" } });
    expect(by("m_lead_again").actions[0]).toMatchObject({ verdict: "skip", reason: "This lead was already contacted" });
    expect(by("m_lead_spoofed").actions[0]).toMatchObject({ verdict: "ask", reason: "Sender failed authentication checks" });
    expect(by("m_forward").actions[0]).toMatchObject({ verdict: "apply" });
    expect(by("m_reply_spoofed").actions[0]).toMatchObject({ verdict: "ask" });
    expect(by("m_suggest").actions[0]).toMatchObject({ verdict: "ask", reason: "Rule is in suggest mode" });
    expect(by("m_news_sure")).toMatchObject({ source: "model", modelCalls: 2, tokensIn: 150, tokensOut: 30 });
    expect(by("m_news_unsure").actions.map((a) => a.verdict)).toEqual(["ask", "ask"]);
    expect(by("m_nothing")).toMatchObject({ matched: false, modelCalls: 1 });

    expect(run.totals).toMatchObject({ checked: 11, matched: 10, wouldAsk: 4, errors: 0, alreadyHandled: 0, aiEmails: 3, modelCalls: 5, tokensIn: 400, tokensOut: 70 });
    const totals = await labRuleTotals(db, run.id);
    expect(totals.find((t) => t.ruleName === "Website leads")).toMatchObject({ matched: 3, wouldAsk: 1 });
    expect(totals.find((t) => t.ruleName === "Newsletters")).toMatchObject({ matched: 2, wouldRun: 1, wouldAsk: 1, tokens: 360 });
  });

  it("agrees with the real pipeline on several rules per email, delays and dropped actions", async () => {
    const label = (name: string) => ({ type: "label" as const, params: { label: name } });
    await addRule(db, { name: "Money", position: 0, continueMatching: true, conditions: { subject: "receipt" }, actions: [label("Money"), { type: "archive", delayMinutes: 2880, cancelIf: ["replied", "starred"] }] });
    await addRule(db, { name: "Shop", position: 1, continueMatching: true, trustLevel: "suggest", conditions: { from: "@shop.test" }, actions: [label("Money"), label("Shop"), { type: "mark_spam" }, { type: "star", delayMinutes: 60 }] });
    const ai = await addRule(db, { name: "Judged", position: 2, continueMatching: true, instructions: "Shops", actions: [label("Judged")] });
    await addRule(db, { name: "Last", position: 3, trustLevel: "auto_all", conditions: { subject: "receipt" }, actions: [{ type: "forward", params: { to: "books@accountant.test" }, delayMinutes: 5 }, { type: "add_to_digest" }] });
    const model = () => fakePlanner({ classify: async (message) => ({ ruleId: message.id === "m1" ? ai : null, confidence: 0.5, reason: "A shop, maybe", usage: { model: "stub", tokensIn: 10, tokensOut: 1 } }) });
    await arrive({ id: "m1", from: "billing@shop.test", subject: "Your receipt", body: "x" });
    await arrive({ id: "m2", from: "news@shop.test", subject: "News", body: "x" });
    await arrive({ id: "m3", from: "friend@x.test", subject: "Lunch?", body: "x" });

    const { run, results } = await dryRun({ kind: "recent", limit: 10 }, model());
    for (const id of ["m1", "m2", "m3"]) await push(id);
    await drain(model());

    for (const result of results) {
      const id = result.messageId!;
      const matches = await db.query("select m.* from decision_matches m join decisions d on d.id = m.decision_id where d.message_id = $1 order by m.position", [id]);
      expect(result.matches, id).toEqual(matches.map((m) => ({ ruleId: m.rule_id, ruleName: m.rule_name, source: m.source, reason: m.reason, confidence: m.confidence })));
      const actions = await db.query("select a.* from actions_log a join decisions d on d.id = a.decision_id where d.message_id = $1 order by a.position", [id]);
      const status = (a: (typeof result.actions)[number]) => (a.verdict === "ask" ? "awaiting_approval" : a.verdict === "skip" ? "skipped" : a.delayMinutes ? "scheduled" : "applied");
      expect(result.actions.map((a) => ({ type: a.type, rule: a.ruleId, name: a.ruleName, status: status(a), reason: a.reason, delay: a.delayMinutes ?? 0, cancelIf: a.cancelIf ?? [] })), id)
        .toEqual(actions.map((a) => ({ type: a.type, rule: a.rule_id, name: a.rule_name, status: a.status, reason: a.policy_reason, delay: a.delay_minutes, cancelIf: a.cancel_if })));
    }

    // Spot checks, so the comparison cannot pass by both sides being empty.
    const first = results.find((r) => r.messageId === "m1")!;
    expect(first.matches.map((m) => [m.ruleName, m.source])).toEqual([["Money", "static"], ["Shop", "static"], ["Judged", "model"], ["Last", "static"]]);
    expect(first.actions.filter((a) => a.dropped).map((a) => [a.ruleName, a.type, a.reason])).toEqual([["Shop", "label", "An earlier action already does this"], ["Shop", "mark_spam", "An earlier action already files this email"]]);
    expect(first.actions.filter((a) => a.delayMinutes).map((a) => [a.type, a.verdict, a.delayMinutes])).toEqual([["archive", "apply", 2880], ["star", "ask", 60], ["forward", "apply", 5]]);
    expect(results.find((r) => r.messageId === "m3")!.matches).toEqual([]);

    // Every match counts for its own rule, judged by that rule's own actions.
    expect(run.totals).toMatchObject({ checked: 3, matched: 2 });
    const totals = Object.fromEntries((await labRuleTotals(db, run.id)).map(({ ruleName, ruleId: _id, ...rest }) => [ruleName, rest]));
    expect(totals).toEqual({
      Money: { matched: 1, wouldRun: 1, wouldAsk: 0, delayed: 1, dropped: 0, tokens: 11 },
      Shop: { matched: 2, wouldRun: 0, wouldAsk: 2, delayed: 2, dropped: 2, tokens: 22 },
      Judged: { matched: 1, wouldRun: 0, wouldAsk: 1, delayed: 0, dropped: 0, tokens: 11 },
      Last: { matched: 1, wouldRun: 1, wouldAsk: 0, delayed: 1, dropped: 0, tokens: 11 },
    });
  });

  it("treats a turned-off rule as on when it is tested alone, and leaves it off", async () => {
    await addRule(db, { name: "Catch all shop mail", position: 0, conditions: { from: "@shop.test" }, actions: [{ type: "star" }] });
    const off = await addRule(db, { name: "Receipts", position: 1, enabled: false, conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });
    await arrive({ id: "m1", from: "billing@shop.test", subject: "Your receipt", body: "x" });
    await arrive({ id: "m2", from: "friend@x.test", subject: "Lunch?", body: "x" });

    const everything = await dryRun({ kind: "recent", limit: 10 });
    expect(everything.results.map((r) => r.ruleName)).toEqual(["Catch all shop mail", null]);

    const alone = await dryRun({ kind: "recent", limit: 10, ruleId: off });
    expect(alone.run).toMatchObject({ ruleScope: "one", ruleName: "Receipts", ruleWasOff: true });
    expect(alone.results.map((r) => r.ruleName)).toEqual(["Receipts", null]);
    expect(alone.results[0]!.actions).toMatchObject([{ type: "archive", verdict: "apply" }]);

    expect((await db.query("select enabled from rules where id = $1", [off]))[0].enabled).toBe(false);
    expect(await requestLabBackfill(db, ACCOUNT, alone.run)).toMatchObject({ ok: false });
    expect(await createLabRun(db, ACCOUNT, { kind: "recent", limit: 10, ruleId: "rule_missing" })).toEqual({ error: "That rule no longer exists" });
  });

  it("tests a typed email and does not keep its body", async () => {
    await addRule(db, { name: "Receipts", conditions: { body: "total due" }, actions: [{ type: "label", params: { label: "Receipts" } }] });
    const before = await snapshot();
    const { run, results } = await dryRun({ kind: "custom", email: { from: "Billing@Shop.test", subject: "Invoice", body: "Total due: 40", authPass: true } });

    expect(run).toMatchObject({ status: "done", kind: "custom", total: 1 });
    expect(run.customEmail).toEqual({ from: "Billing@Shop.test", subject: "Invoice", authPass: true });
    expect(results).toMatchObject([{ messageId: null, fromEmail: "billing@shop.test", matched: true, ruleName: "Receipts", source: "static", confidence: 1 }]);
    expect(await snapshot()).toEqual(before);
    expect((await labBackfillState(db, ACCOUNT, run)).blocked).toBeTruthy();
  });

  it("records an email it could not check and carries on", async () => {
    const rule = await addRule(db, { name: "Newsletters", instructions: "Newsletters", actions: [{ type: "archive" }] });
    await arrive({ id: "m1", from: "a@x.test", subject: "One", body: "x" });
    await arrive({ id: "m2", from: "b@x.test", subject: "Two", body: "x" });
    const planner = fakePlanner({
      classify: async (message) => {
        if (message.id === "m1") throw new Error("model unavailable");
        return { ruleId: rule, confidence: 0.9, reason: "Newsletter" };
      },
    });
    const { run, results } = await dryRun({ kind: "recent", limit: 10 }, planner);
    expect(run.status).toBe("done");
    expect(results[0]).toMatchObject({ matched: false, error: "model unavailable", subject: "One" });
    expect(results[1]).toMatchObject({ matched: true });
    expect(run.totals).toMatchObject({ checked: 2, matched: 1, errors: 1 });
  });

  it("lists past runs newest first and deletes one with its results", async () => {
    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });
    await arrive({ id: "m1", from: "billing@shop.test", subject: "Receipt", body: "x" });
    const first = await dryRun({ kind: "recent", limit: 10 });
    const second = await dryRun({ kind: "recent", limit: 25 });
    expect((await listLabRuns(db, ACCOUNT)).map((r) => r.id).sort()).toEqual([first.run.id, second.run.id].sort());
    expect(second.run).toMatchObject({ messageLimit: 25, total: 1, totals: { checked: 1, matched: 1 } });

    expect(await deleteLabRun(db, "acct_other", first.run.id)).toBe(false);
    expect(await deleteLabRun(db, ACCOUNT, first.run.id)).toBe(true);
    expect(await listLabRuns(db, ACCOUNT)).toHaveLength(1);
    expect((await db.query("select count(*)::int as n from lab_results where run_id = $1", [first.run.id]))[0].n).toBe(0);
  });
});

describe("backfill", () => {
  it("applies the rules once, however many times it is asked", async () => {
    await addRule(db, { name: "Receipts", position: 0, conditions: { subject: "receipt" }, actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }] });
    await addRule(db, { name: "Send to accountant", position: 1, trustLevel: "auto_reversible", conditions: { from: "@taxes.test" }, actions: [{ type: "forward", params: { to: "books@accountant.test" } }] });
    await arrive({ id: "m_handled", from: "billing@shop.test", subject: "Receipt 1", body: "x" });
    await push("m_handled");
    await drain();
    await arrive({ id: "m_receipt", from: "billing@shop.test", subject: "Receipt 2", body: "x" });
    await arrive({ id: "m_forward", from: "clerk@taxes.test", subject: "Statement", body: "x" });
    await arrive({ id: "m_nothing", from: "friend@x.test", subject: "Lunch?", body: "x" });

    const { run, results } = await dryRun({ kind: "recent", limit: 10 });
    expect(results.find((r) => r.messageId === "m_handled")).toMatchObject({ hadDecision: true, matched: true });
    expect(await labBackfillState(db, ACCOUNT, run)).toMatchObject({ blocked: null, eligible: 2, eligibleNeedingApproval: 1, eligibleSendingAlone: 0, requested: 0 });

    expect(await requestLabBackfill(db, ACCOUNT, run)).toEqual({ ok: true, queued: 2 });
    expect(await requestLabBackfill(db, ACCOUNT, run)).toEqual({ ok: true, queued: 0 });
    expect((await db.query("select count(*)::int as n from jobs where type = 'process-message' and status = 'queued'"))[0].n).toBe(2);
    expect(await labBackfillState(db, ACCOUNT, run)).toMatchObject({ eligible: 0, requested: 2, done: 0 });

    await drain();
    const counts = async () => ({
      decisions: (await db.query("select count(*)::int as n from decisions"))[0].n,
      actions: (await db.query("select count(*)::int as n from actions_log"))[0].n,
      sent: (await db.query("select count(*)::int as n from sandbox_messages where kind = 'sent'"))[0].n,
    });
    // Three decisions: the one handled earlier and the two applied. The unmatched email is left alone.
    expect(await counts()).toEqual({ decisions: 3, actions: 5, sent: 0 });
    expect(await createSandboxStore(db, ACCOUNT).get("m_receipt")).toMatchObject({ labels: ["Receipts"], archived: true });
    // The outbound action still waits for approval, as it would for live mail.
    expect((await db.query("select a.status from actions_log a join decisions d on d.id = a.decision_id where d.message_id = 'm_forward'"))[0].status).toBe("awaiting_approval");
    expect(await labBackfillState(db, ACCOUNT, run)).toMatchObject({ requested: 2, done: 2, failed: 0 });

    // Asking again, from this run or a fresh one, changes nothing.
    expect(await requestLabBackfill(db, ACCOUNT, run)).toEqual({ ok: true, queued: 0 });
    const again = await dryRun({ kind: "recent", limit: 10 });
    expect(await requestLabBackfill(db, ACCOUNT, again.run)).toEqual({ ok: true, queued: 0 });
    await drain();
    expect(await counts()).toEqual({ decisions: 3, actions: 5, sent: 0 });
  });

  it("applies a new rule to mail the app has already seen, once", async () => {
    // Three emails arrive and are processed before any rule exists; a fourth is never seen by the app.
    for (const id of ["m_r1", "m_r2", "m_other"]) await arrive({ id, from: id === "m_other" ? "friend@x.test" : "billing@shop.test", subject: id === "m_other" ? "Lunch?" : `Receipt ${id}`, body: "x" });
    for (const id of ["m_r1", "m_r2", "m_other"]) await push(id);
    await drain();
    await arrive({ id: "m_unseen", from: "billing@shop.test", subject: "Receipt unseen", body: "x" });
    expect((await db.query("select status from decisions order by message_id")).map((row) => row.status)).toEqual(["no_match", "no_match", "no_match"]);
    const firstIds = await db.query("select id, message_id, created_at from decisions order by message_id");

    // The user writes the rule afterwards and tries it in the lab.
    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }] });
    const { run, results } = await dryRun({ kind: "recent", limit: 10 });
    // Mail that only ever got "no rule matched" is not shown as already handled.
    expect(results.filter((r) => r.matched).map((r) => [r.messageId, r.hadDecision])).toEqual([["m_r1", false], ["m_r2", false], ["m_unseen", false]]);
    expect(await labBackfillState(db, ACCOUNT, run)).toMatchObject({ blocked: null, eligible: 3, requested: 0 });

    expect(await requestLabBackfill(db, ACCOUNT, run)).toEqual({ ok: true, queued: 3 });
    expect(await labBackfillState(db, ACCOUNT, run)).toMatchObject({ eligible: 0, requested: 3, done: 0, failed: 0 });
    // Seen mail is queued as a reprocess request named after the run; unseen mail under its normal key.
    expect((await db.query("select key, payload->>'reprocess' as reprocess from jobs where type = 'process-message' and status = 'queued' order by key"))).toEqual([
      { key: `msg:${ACCOUNT}:m_r1:re:${run.id}`, reprocess: "true" }, { key: `msg:${ACCOUNT}:m_r2:re:${run.id}`, reprocess: "true" }, { key: `msg:${ACCOUNT}:m_unseen`, reprocess: null },
    ]);
    await drain();

    const state = async () => ({
      decisions: await db.query("select id, message_id, created_at, status, rule_name, reprocess_count from decisions order by message_id"),
      actions: await db.query("select d.message_id, a.type, a.status from actions_log a join decisions d on d.id = a.decision_id order by d.message_id, a.position"),
      mailbox: await db.query("select id, labels, archived from sandbox_messages order by id"),
    });
    const applied = await state();
    expect(applied.decisions.map((d) => [d.message_id, d.status, d.rule_name, d.reprocess_count])).toEqual([
      ["m_other", "no_match", null, 0], ["m_r1", "applied", "Receipts", 1], ["m_r2", "applied", "Receipts", 1], ["m_unseen", "applied", "Receipts", 0],
    ]);
    // The old decisions were replaced in place: same ids and dates, still one decision per email.
    for (const old of firstIds) expect(applied.decisions.find((d) => d.message_id === old.message_id)).toMatchObject({ id: old.id, created_at: old.created_at });
    expect(applied.actions).toHaveLength(6);
    expect(applied.mailbox.filter((m) => m.archived).map((m) => m.id)).toEqual(["m_r1", "m_r2", "m_unseen"]);
    expect(await labBackfillState(db, ACCOUNT, run)).toMatchObject({ eligible: 0, requested: 3, done: 3, failed: 0 });

    // Running it twice changes nothing more: from the same run, from a fresh run, or by running the old jobs again.
    expect(await requestLabBackfill(db, ACCOUNT, run)).toEqual({ ok: true, queued: 0 });
    const again = await dryRun({ kind: "recent", limit: 10 });
    expect(again.results.filter((r) => r.matched).every((r) => r.hadDecision)).toBe(true);
    expect(await labBackfillState(db, ACCOUNT, again.run)).toMatchObject({ eligible: 0 });
    expect(await requestLabBackfill(db, ACCOUNT, again.run)).toEqual({ ok: true, queued: 0 });
    await db.query("update jobs set status = 'queued', run_at = now() where type = 'process-message'");
    await drain();
    expect(await state()).toEqual(applied);
  });

  it("does not offer mail that already has an action, whatever its status", async () => {
    await addRule(db, { name: "Ask first", trustLevel: "suggest", conditions: { subject: "invoice" }, actions: [{ type: "archive" }] });
    await arrive({ id: "m_inv", from: "billing@shop.test", subject: "Invoice", body: "x" });
    await push("m_inv");
    await drain();
    const { run, results } = await dryRun({ kind: "recent", limit: 10 });
    expect(results[0]).toMatchObject({ matched: true, hadDecision: true });
    expect(await labBackfillState(db, ACCOUNT, run)).toMatchObject({ eligible: 0 });
    expect(await requestLabBackfill(db, ACCOUNT, run)).toEqual({ ok: true, queued: 0 });
    expect(await db.query("select 1 from jobs where key like '%:re:%'")).toEqual([]);
  });
});

describe("testing one email from the mailbox", () => {
  it("looks at that email only, and changes nothing", async () => {
    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });
    await arrive({ id: "one", from: "a@shop.test", subject: "Your receipt", body: "x" });
    await arrive({ id: "two", from: "a@shop.test", subject: "Another receipt", body: "x" });
    const log: string[] = [];
    const { run, results } = await dryRun({ kind: "message", messageId: "one" }, undefined, noWrites(log));
    expect(run).toMatchObject({ status: "done", messageId: "one" });
    expect(results).toMatchObject([{ messageId: "one", matched: true, ruleName: "Receipts" }]);
    expect(log).toEqual([]);
  });
  it("ends with a reason when the email is gone", async () => {
    const { run, results } = await dryRun({ kind: "message", messageId: "nowhere" });
    expect(run.status).not.toBe("running");
    expect(results.filter((result) => result.matched)).toEqual([]);
  });
});
