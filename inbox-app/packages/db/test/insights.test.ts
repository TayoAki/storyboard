import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  actionsByType, createDb, deleteModelPrice, emailsPerDay, insightRange, leadEmails, listModelPrices, migrate, reliability, insightRuleStats, setModelPrice, usage, usageCsv,
  type Db,
} from "../src/index";

const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgres://inbox:inbox@localhost:5432/inbox_test";
const ME = "acct_me";
const NOW = new Date("2026-06-15T12:00:00Z");
const week = (zone = "UTC") => insightRange(ME, 7, zone, NOW);

let db: Db;

type Seed = {
  id: string; at: string; account?: string; rule?: "r_receipts" | "r_leads" | null; source?: string | null; status: string;
  model?: string; tokens?: [number, number]; actions?: [type: string, status: string, extra?: { approved?: boolean; appliedAt?: string }][];
};

async function seedDecision(seed: Seed) {
  const account = seed.account ?? ME;
  const ruleName = seed.rule === "r_receipts" ? "Receipts" : seed.rule === "r_leads" ? "Leads" : null;
  await db.query(
    `insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, rule_id, rule_name, source, reason, model, tokens_in, tokens_out, status, created_at)
     values ($1, $2, $1, $1, 'a@b.test', 'Subject', $3, $4, $5, 'because', $6, $7, $8, $9, $10)`,
    [seed.id, account, account === ME ? (seed.rule ?? null) : null, ruleName, seed.source ?? null, seed.model ?? null, seed.tokens?.[0] ?? 0, seed.tokens?.[1] ?? 0, seed.status, seed.at],
  );
  for (const [position, [type, status, extra]] of (seed.actions ?? []).entries()) {
    await db.query(
      `insert into actions_log (id, decision_id, position, type, tier, params, status, policy_reason, applied_at, asked, ask_reason)
       values ($1, $2, $3, $4, $5, '{}', $6, $7, $8, $9, $10)`,
      [`${seed.id}_${position}`, seed.id, position, type, type === "send_lead_email" ? 2 : 1, status,
        // As the app writes it: once a person decides, policy_reason says so and the reason for asking stays in ask_reason.
        extra?.approved ? "Approved by user" : status === "rejected" ? "Rejected by user" : status === "awaiting_approval" ? "Rule is in suggest mode" : "Reversible action",
        ["applied", "undone"].includes(status) ? (extra?.appliedAt ?? seed.at) : null,
        Boolean(extra?.approved) || ["awaiting_approval", "rejected"].includes(status),
        extra?.approved || ["awaiting_approval", "rejected"].includes(status) ? "Rule is in suggest mode" : null],
    );
  }
}

beforeAll(async () => {
  db = createDb(TEST_URL);
  await db.query("drop schema public cascade; create schema public;");
  await migrate(db);
  await db.query("insert into users (id, email) values ('u1', 'me@x.test'), ('u2', 'other@x.test')");
  await db.query("insert into mail_accounts (id, user_id, provider, email) values ($1, 'u1', 'sandbox', 'me@x.test'), ('acct_other', 'u2', 'sandbox', 'other@x.test')", [ME]);
  await db.query(
    `insert into rules (id, mail_account_id, name, kind, lead_source, position) values
       ('r_receipts', $1, 'Receipts', 'standard', null, 0),
       ('r_leads', $1, 'Leads', 'lead_source', '{"dailyCap": 20, "trustedSenders": [], "template": {"subject": "s", "body": "b"}}', 1)`,
    [ME],
  );

  const seeds: Seed[] = [
    { id: "d1", at: "2026-06-15T09:00Z", rule: "r_receipts", source: "static", status: "applied", actions: [["label", "applied"], ["archive", "applied"]] },
    { id: "d2", at: "2026-06-15T10:00Z", rule: "r_receipts", source: "static", status: "applied", actions: [["label", "applied"], ["archive", "undone"]] },
    { id: "d3", at: "2026-06-14T23:30Z", rule: "r_receipts", source: "pattern", status: "applied", actions: [["archive", "applied"]] },
    { id: "d4", at: "2026-06-14T08:00Z", rule: "r_leads", source: "model", status: "awaiting_approval", model: "gpt", tokens: [1000, 100], actions: [["label", "awaiting_approval"], ["send_lead_email", "awaiting_approval"]] },
    { id: "d5", at: "2026-06-13T08:00Z", rule: "r_leads", source: "static", status: "applied", actions: [["label", "applied"], ["send_lead_email", "applied", { approved: true, appliedAt: "2026-06-13T09:00Z" }]] },
    { id: "d6", at: "2026-06-13T10:00Z", rule: "r_leads", source: "model", status: "skipped", model: "gpt", tokens: [2000, 200], actions: [["send_lead_email", "rejected"]] },
    { id: "d7", at: "2026-06-12T08:00Z", status: "no_match", model: "gpt", tokens: [500, 50] },
    { id: "d8", at: "2026-06-12T09:00Z", status: "no_match" },
    { id: "d9", at: "2026-06-11T08:00Z", rule: "r_receipts", source: "static", status: "failed", actions: [["archive", "failed"]] },
    { id: "d10", at: "2026-06-11T09:00Z", status: "skipped" }, // the owner's own sent mail: not incoming
    { id: "d11", at: "2026-06-01T08:00Z", rule: "r_receipts", source: "static", status: "applied", actions: [["archive", "applied"]] }, // outside 7 days
    { id: "d12", at: "2026-06-15T08:00Z", account: "acct_other", rule: "r_receipts", source: "model", status: "applied", model: "gpt", tokens: [9999, 999], actions: [["archive", "applied"]] },
    { id: "d13", at: "2026-06-10T08:00Z", rule: "r_receipts", source: "model", status: "applied", model: "claude-x", tokens: [300, 30], actions: [["archive", "applied"]] },
  ];
  for (const seed of seeds) await seedDecision(seed);

  await db.query(
    // e1 is about an email with a decision (d1), e2 about one that was never processed, e3 predates email ids on events.
    // e5 names d1 too, but belongs to another account, so it must not match this account's decision.
    `insert into inbound_events (mail_account_id, provider, provider_event_id, payload, received_at, message_id) values
       ($1, 'sandbox', 'e1', '{}', '2026-06-15T09:00Z', 'd1'), ($1, 'sandbox', 'e2', '{}', '2026-06-14T09:00Z', 'never_processed'), ($1, 'sandbox', 'e3', '{}', '2026-06-10T09:00Z', null),
       ($1, 'sandbox', 'e4', '{}', '2026-05-01T09:00Z', 'd11'), ('acct_other', 'sandbox', 'e5', '{}', '2026-06-15T09:00Z', 'd1')`,
    [ME],
  );
  const mine = JSON.stringify({ accountId: ME });
  await db.query(
    `insert into jobs (type, key, payload, status, attempts, created_at, run_at) values
       ('process-message', 'j1', $1, 'done', 1, '2026-06-15T09:00Z', '2026-06-15T09:00Z'),
       ('process-message', 'j2', $1, 'done', 3, '2026-06-14T09:00Z', '2026-06-14T09:00Z'),
       ('process-message', 'j3', $1, 'queued', 0, '2026-06-15T11:00Z', '2026-06-15T11:00Z'),
       ('process-message', 'j4', $1, 'dead', 5, '2026-06-12T09:00Z', '2026-06-12T09:00Z'),
       ('process-message', 'j5', $1, 'done', 1, '2026-05-01T09:00Z', '2026-05-01T09:00Z'),
       ('process-message', 'j6', '{"accountId": "acct_other"}', 'dead', 5, '2026-06-15T09:00Z', '2026-06-15T09:00Z'),
       ('send-digest', 'j7', $1, 'queued', 0, '2026-06-15T09:00Z', now() + interval '1 day'),
       ('execute-action', 'j8', '{"actionId": "d4_0"}', 'queued', 0, '2026-06-15T11:30Z', '2026-06-15T11:30Z'),
       ('execute-action', 'j9', '{"actionId": "d12_0"}', 'queued', 0, '2026-06-15T08:00Z', '2026-06-15T08:00Z')`,
    [mine],
  );
});
afterAll(() => db.close());

const blank = { total: 0, auto: 0, approval: 0, noMatch: 0, failed: 0, other: 0, byCondition: 0, byPattern: 0, byModel: 0, byConversation: 0, noDecision: 0 };

describe("insight queries", () => {
  it("counts incoming emails per day by outcome and by how they were decided", async () => {
    expect(await emailsPerDay(db, week())).toEqual([
      { day: "2026-06-09", ...blank },
      { day: "2026-06-10", ...blank, total: 1, auto: 1, byModel: 1 },
      { day: "2026-06-11", ...blank, total: 1, failed: 1, byCondition: 1 },
      { day: "2026-06-12", ...blank, total: 2, noMatch: 2, byModel: 1, noDecision: 1 },
      { day: "2026-06-13", ...blank, total: 2, approval: 2, byCondition: 1, byModel: 1 },
      { day: "2026-06-14", ...blank, total: 2, auto: 1, approval: 1, byPattern: 1, byModel: 1 },
      { day: "2026-06-15", ...blank, total: 2, auto: 2, byCondition: 2 },
    ]);
  });

  it("widens with the period and buckets days in the chosen time zone", async () => {
    const month = await emailsPerDay(db, insightRange(ME, 30, "UTC", NOW));
    expect(month).toHaveLength(30);
    expect(month.reduce((sum, day) => sum + day.total, 0)).toBe(11);
    expect(month.find((day) => day.day === "2026-06-01")).toMatchObject({ total: 1, auto: 1 });
    // 23:30 UTC on the 14th is already the 15th in Tokyo.
    const tokyo = await emailsPerDay(db, week("Asia/Tokyo"));
    expect(tokyo.at(-1)).toMatchObject({ day: "2026-06-15", total: 3, byPattern: 1 });
    expect(tokyo.find((day) => day.day === "2026-06-14")).toMatchObject({ total: 1 });
  });

  it("reports each rule with its undo and reject rates", async () => {
    const [receipts, leads, ...rest] = await insightRuleStats(db, week());
    expect(rest).toEqual([]);
    expect(receipts).toEqual({
      key: "r_receipts", ruleName: "Receipts", exists: true, matches: 5, actionsRun: 6, neededApproval: 0, waiting: 0, rejected: 0, undone: 1, failed: 1,
      undoRate: 1 / 6, rejectRate: null,
    });
    expect(leads).toEqual({
      key: "r_leads", ruleName: "Leads", exists: true, matches: 3, actionsRun: 2, neededApproval: 4, waiting: 2, rejected: 1, undone: 0, failed: 0,
      undoRate: 0, rejectRate: 0.5,
    });
  });

  it("keeps a deleted rule's history under its name", async () => {
    await db.tx(async (tx) => {
      await tx.query("delete from rules where id = 'r_receipts'");
      const stats = await insightRuleStats(tx, week());
      expect(stats.find((rule) => rule.ruleName === "Receipts")).toMatchObject({ key: "deleted:Receipts", exists: false, matches: 5 });
      throw new Error("roll back");
    }).catch((error) => expect(error.message).toBe("roll back"));
  });

  it("counts actions by type", async () => {
    expect(await actionsByType(db, week())).toEqual([
      { type: "archive", run: 4, undone: 1, neededApproval: 0, failed: 1 },
      { type: "label", run: 3, undone: 0, neededApproval: 1, failed: 0 },
      { type: "send_lead_email", run: 1, undone: 0, neededApproval: 3, failed: 0 },
    ]);
  });

  it("counts lead emails by the day they were sent, with the rule's cap", async () => {
    const leads = await leadEmails(db, week());
    expect(leads.total).toBe(1);
    expect(leads.perDay.filter((day) => day.sent > 0)).toEqual([{ day: "2026-06-13", sent: 1 }]);
    expect(leads.caps).toEqual([{ ruleName: "Leads", enabled: true, dailyCap: 20 }]);
    expect(leads.capTimezone).toBeTruthy();
  });

  it("reports reliability for this account only", async () => {
    const result = await reliability(db, week());
    expect(result.eventsReceived).toBe(3);
    // Matched exactly on the email id: one processed, one not, one stored before ids were recorded.
    expect(result).toMatchObject({ eventsProcessed: 1, eventsNotProcessed: 1, eventsUntracked: 1 });
    expect(await reliability(db, insightRange("acct_other", 7, "UTC", NOW))).toMatchObject({ eventsReceived: 1, eventsProcessed: 0, eventsNotProcessed: 1 });
    expect(result.messages).toEqual({ total: 4, done: 2, waiting: 1, dead: 1, retried: 2, extraAttempts: 6 });
    // j3 and j8 are waiting; tomorrow's digest (j7) is scheduled, not stuck; j9 belongs to someone else.
    expect(result.backlog).toBe(2);
    expect(result.oldestWaitingSince).toEqual(new Date("2026-06-15T11:00:00Z"));
    expect(result.deadNow).toBe(1);
  });

  it("returns zeros, not errors, for an account with no data", async () => {
    const range = insightRange("acct_nobody", 7, "UTC", NOW);
    expect((await emailsPerDay(db, range)).every((day) => day.total === 0)).toBe(true);
    expect(await insightRuleStats(db, range)).toEqual([]);
    expect(await actionsByType(db, range)).toEqual([]);
    expect(await leadEmails(db, range)).toMatchObject({ total: 0, caps: [] });
    expect(await reliability(db, range)).toEqual({ eventsReceived: 0, eventsProcessed: 0, eventsNotProcessed: 0, eventsUntracked: 0, messages: { total: 0, done: 0, waiting: 0, dead: 0, retried: 0, extraAttempts: 0 }, backlog: 0, oldestWaitingSince: null, deadNow: 0 });
    expect((await usage(db, range)).totals).toMatchObject({ emails: 0, tokensIn: 0, cost: null });
  });
});

describe("usage", () => {
  it("sums tokens per day and per model, with no cost until a price is entered", async () => {
    const data = await usage(db, week());
    expect(data.totals).toEqual({ emails: 10, modelCalls: 4, withoutModel: 5, tokensIn: 3800, tokensOut: 380, cost: null, costComplete: false });
    expect(data.models).toEqual([
      { model: "claude-x", modelCalls: 1, tokensIn: 300, tokensOut: 30, price: null, cost: null },
      { model: "gpt", modelCalls: 3, tokensIn: 3500, tokensOut: 350, price: null, cost: null },
    ]);
    expect(data.days.find((day) => day.day === "2026-06-14")).toEqual({ day: "2026-06-14", emails: 2, modelCalls: 1, withoutModel: 1, tokensIn: 1000, tokensOut: 100, cost: null, costComplete: false });
    expect(data.days.every((day) => day.cost === null)).toBe(true);
  });

  it("works out cost only from the user's prices, and says when it is partial", async () => {
    await setModelPrice(db, ME, { model: "gpt", inputPerMillion: 1, outputPerMillion: 2 });
    await setModelPrice(db, "acct_other", { model: "claude-x", inputPerMillion: 99, outputPerMillion: 99 }); // someone else's price is not used
    expect(await listModelPrices(db, ME)).toEqual([{ model: "gpt", inputPerMillion: 1, outputPerMillion: 2 }]);

    const data = await usage(db, week());
    expect(data.totals.cost).toBeCloseTo(0.0042, 10);
    expect(data.totals.costComplete).toBe(false); // claude-x has no price
    expect(data.models.find((model) => model.model === "gpt")!.cost).toBeCloseTo(0.0042, 10);
    expect(data.models.find((model) => model.model === "claude-x")!.cost).toBeNull();
    const day14 = data.days.find((day) => day.day === "2026-06-14")!;
    expect(day14.cost).toBeCloseTo(0.0012, 10);
    expect(day14.costComplete).toBe(true);
    expect(data.days.find((day) => day.day === "2026-06-10")).toMatchObject({ cost: null, costComplete: false });
    expect(data.days.find((day) => day.day === "2026-06-15")).toMatchObject({ cost: null, costComplete: true, tokensIn: 0 });

    const csv = usageCsv(data).split("\n");
    expect(csv[0]).toBe("day,emails,ai_calls,decided_without_ai,tokens_in,tokens_out,cost_usd,cost_covers_all_models");
    expect(csv).toContain("2026-06-14,2,1,1,1000,100,0.001200,yes");
    expect(csv).toContain("2026-06-10,1,1,0,300,30,,");
    expect(csv).toHaveLength(9); // header, 7 days, trailing newline

    await setModelPrice(db, ME, { model: "gpt", inputPerMillion: 10, outputPerMillion: 20 });
    expect((await usage(db, week())).totals.cost).toBeCloseTo(0.042, 10);
    expect(await deleteModelPrice(db, ME, "gpt")).toBe(true);
    expect(await deleteModelPrice(db, ME, "gpt")).toBe(false);
    expect((await usage(db, week())).totals.cost).toBeNull();
  });
});
