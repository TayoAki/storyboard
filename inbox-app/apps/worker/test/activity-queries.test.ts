import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  activityCounts, countActivity, decodeCursor, getActivityRows, getDecisionDetail, listActivity, listActivitySince, listFailures, listReviewItems,
  type ActivityFilters, type Db,
} from "@app/db";
import { ACCOUNT, addRule, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
afterAll(() => db.close());

const OTHER = "acct_other";

type Seed = { id: string; at: string; from: string; subject: string; rule?: "receipts" | "leads"; source?: string; status: string; account?: string };

// Twelve emails over three days, plus one in another account. Times are UTC.
const SEED: Seed[] = [
  { id: "d01", at: "2026-03-08T09:00:00Z", from: "billing@shop.test", subject: "Your receipt #1", rule: "receipts", source: "static", status: "applied" },
  { id: "d02", at: "2026-03-08T10:00:00Z", from: "news@brand.test", subject: "Spring sale", status: "no_match" },
  { id: "d03", at: "2026-03-08T11:00:00Z", from: "billing@shop.test", subject: "Your receipt #2", rule: "receipts", source: "pattern", status: "applied" },
  { id: "d04", at: "2026-03-09T08:00:00Z", from: "dana@acme.test", subject: "Quote request", rule: "leads", source: "model", status: "awaiting_approval" },
  { id: "d05", at: "2026-03-09T09:30:00Z", from: "billing@shop.test", subject: "Invoice 100% paid", rule: "receipts", source: "static", status: "applied" },
  { id: "d06", at: "2026-03-09T12:00:00Z", from: "me@mycompany.com", subject: "Re: lunch", status: "skipped" },
  { id: "d07", at: "2026-03-09T15:00:00Z", from: "lee@acme.test", subject: "Pricing question", rule: "leads", source: "model", status: "failed" },
  { id: "d08", at: "2026-03-10T02:00:00Z", from: "billing@shop.test", subject: "Your receipt #3", rule: "receipts", source: "static", status: "applied" },
  // Three rows with exactly the same timestamp, to prove the cursor's tie-break.
  { id: "d09", at: "2026-03-10T07:00:00Z", from: "a@tie.test", subject: "Tie A", status: "no_match" },
  { id: "d10", at: "2026-03-10T07:00:00Z", from: "b@tie.test", subject: "Tie B", status: "no_match" },
  { id: "d11", at: "2026-03-10T07:00:00Z", from: "c@tie.test", subject: "Tie C", status: "no_match" },
  { id: "d12", at: "2026-03-10T18:00:00Z", from: "sam_o@acme.test", subject: "Order confirmation", rule: "receipts", source: "static", status: "planned" },
  { id: "x01", at: "2026-03-10T19:00:00Z", from: "billing@shop.test", subject: "Your receipt (other account)", status: "no_match", account: OTHER },
];

const RULE = { receipts: "rule_receipts", leads: "rule_leads" } as const;

async function insertDecision(seed: Seed) {
  await db.query(
    `insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, rule_id, rule_name, source, reason, confidence, status, created_at)
     values ($1, $2, $3, $3, $4, $5, $6, $7, $8, 'seeded', $9, $10, $11)`,
    [seed.id, seed.account ?? ACCOUNT, `m_${seed.id}`, seed.from, seed.subject, seed.rule ? RULE[seed.rule] : null, seed.rule ?? null,
     seed.source ?? null, seed.source === "model" ? 0.6 : null, seed.status, seed.at],
  );
}

async function insertAction(id: string, decisionId: string, position: number, type: string, status: string, extra: { inverse?: boolean; undone?: boolean; tier?: number } = {}) {
  await db.query(
    `insert into actions_log (id, decision_id, position, type, tier, params, status, policy_reason, inverse, undone_at, applied_at)
     values ($1, $2, $3, $4, $5, '{}', $6, 'seeded', $7, $8, now())`,
    [id, decisionId, position, type, extra.tier ?? 1, status, extra.inverse ? JSON.stringify({ op: "x" }) : null, extra.undone ? new Date() : null],
  );
}

beforeEach(async () => {
  await reset(db);
  await db.query("insert into users (id, email) values ('user_other', 'other@elsewhere.test')");
  await db.query("insert into mail_accounts (id, user_id, provider, email) values ($1, 'user_other', 'sandbox', 'other@elsewhere.test')", [OTHER]);
  await addRule(db, { id: RULE.receipts, name: "receipts" });
  await addRule(db, { id: RULE.leads, name: "leads" });
  for (const seed of SEED) await insertDecision(seed);
  // d01: both actions still undoable. d03: already undone. d05: one undoable. d08: sent mail only (never undoable).
  await insertAction("a01a", "d01", 0, "label", "applied", { inverse: true });
  await insertAction("a01b", "d01", 1, "archive", "applied", { inverse: true });
  await insertAction("a03", "d03", 0, "archive", "undone", { inverse: true, undone: true });
  await insertAction("a04", "d04", 0, "send_lead_email", "awaiting_approval", { tier: 2 });
  await insertAction("a05", "d05", 0, "archive", "applied", { inverse: true });
  await insertAction("a07", "d07", 0, "archive", "failed");
  await insertAction("a08", "d08", 0, "forward", "applied", { tier: 2 });
  await insertAction("ax1", "x01", 0, "archive", "awaiting_approval");
});

const ids = async (filters: ActivityFilters) => (await listActivity(db, ACCOUNT, filters, { limit: 100 })).rows.map((row) => row.id);

describe("activity filters", () => {
  it("lists only the account's own emails, newest first", async () => {
    expect(await ids({})).toEqual(["d12", "d11", "d10", "d09", "d08", "d07", "d06", "d05", "d04", "d03", "d02", "d01"]);
    expect(await countActivity(db, ACCOUNT)).toBe(12);
    expect(await countActivity(db, OTHER)).toBe(1);
  });

  it("filters by status, rule and how it was decided", async () => {
    expect(await ids({ status: "applied" })).toEqual(["d08", "d05", "d03", "d01"]);
    expect(await ids({ status: "failed" })).toEqual(["d07"]);
    expect(await ids({ rule: RULE.leads })).toEqual(["d07", "d04"]);
    expect(await ids({ rule: "none" })).toEqual(["d11", "d10", "d09", "d06", "d02"]);
    expect(await ids({ source: "static" })).toEqual(["d12", "d08", "d05", "d01"]);
    expect(await ids({ source: "pattern" })).toEqual(["d03"]);
    expect(await ids({ source: "model", status: "failed" })).toEqual(["d07"]);
    expect(await countActivity(db, ACCOUNT, { rule: RULE.receipts, status: "applied" })).toBe(4);
  });

  it("filters to emails that still have something to undo", async () => {
    // d03 was already undone and d08 only sent mail, so neither counts.
    expect(await ids({ undoable: true })).toEqual(["d05", "d01"]);
    const [row] = (await listActivity(db, ACCOUNT, { undoable: true, q: "receipt #1" })).rows;
    expect(row!.actions.map((action) => [action.id, action.undoable])).toEqual([["a01a", true], ["a01b", true]]);
  });

  it("filters by a date range in the reader's time zone", async () => {
    expect(await ids({ from: "2026-03-09", to: "2026-03-09" })).toEqual(["d07", "d06", "d05", "d04"]);
    // 02:00 UTC on the 10th is still the evening of the 9th in New York.
    expect(await ids({ from: "2026-03-09", to: "2026-03-09", tz: "America/New_York" })).toEqual(["d08", "d07", "d06", "d05", "d04"]);
    expect(await ids({ from: "2026-03-10" })).toEqual(["d12", "d11", "d10", "d09", "d08"]);
    expect(await ids({ to: "2026-03-08" })).toEqual(["d03", "d02", "d01"]);
    // A bad date or zone is ignored rather than failing the page.
    expect(await ids({ from: "not-a-date", tz: "Mars/Olympus" })).toHaveLength(12);
  });

  it("searches sender and subject, ignoring case, treating % and _ as plain characters", async () => {
    expect(await ids({ q: "ACME" })).toEqual(["d12", "d07", "d04"]);
    expect(await ids({ q: "receipt" })).toEqual(["d08", "d03", "d01"]);
    expect(await ids({ q: "100%" })).toEqual(["d05"]);
    expect(await ids({ q: "%" })).toEqual(["d05"]);
    expect(await ids({ q: "sam_o" })).toEqual(["d12"]);
    expect(await ids({ q: "_" })).toEqual(["d12"]);
    expect(await ids({ q: "billing", status: "applied", from: "2026-03-09" })).toEqual(["d08", "d05"]);
    expect(await ids({ q: "nobody" })).toEqual([]);
  });
});

describe("activity pagination", () => {
  it("walks every row once, including rows with identical timestamps", async () => {
    const seen: string[] = [];
    let before: string | null = null;
    let pages = 0;
    do {
      const page = await listActivity(db, ACCOUNT, {}, { before, limit: 2 });
      seen.push(...page.rows.map((row) => row.id));
      before = page.nextCursor;
      pages++;
    } while (before);
    expect(seen).toEqual(["d12", "d11", "d10", "d09", "d08", "d07", "d06", "d05", "d04", "d03", "d02", "d01"]);
    expect(pages).toBe(6);
  });

  it("keeps later pages unchanged while new emails arrive, and reports the new ones separately", async () => {
    const first = await listActivity(db, ACCOUNT, {}, { limit: 5 });
    expect(first.rows.map((row) => row.id)).toEqual(["d12", "d11", "d10", "d09", "d08"]);

    await insertDecision({ id: "d13", at: "2026-03-11T08:00:00Z", from: "new@acme.test", subject: "Brand new", status: "no_match" });
    await insertDecision({ id: "d14", at: "2026-03-11T08:00:01Z", from: "billing@shop.test", subject: "Newest receipt", status: "no_match" });

    const second = await listActivity(db, ACCOUNT, {}, { before: first.nextCursor, limit: 5 });
    expect(second.rows.map((row) => row.id)).toEqual(["d07", "d06", "d05", "d04", "d03"]);

    const fresh = await listActivitySince(db, ACCOUNT, {}, first.rows[0]!.cursor);
    expect(fresh.map((row) => row.id).filter((id) => id !== "d12")).toEqual(["d14", "d13"]);
    // New rows respect the filters too.
    expect((await listActivitySince(db, ACCOUNT, { q: "acme" }, first.rows[0]!.cursor)).map((row) => row.id)).toEqual(["d13", "d12"]);
  });

  it("pages within a filter and rejects a damaged cursor by starting over", async () => {
    const page = await listActivity(db, ACCOUNT, { rule: "none" }, { limit: 2 });
    expect(page.rows.map((row) => row.id)).toEqual(["d11", "d10"]);
    const next = await listActivity(db, ACCOUNT, { rule: "none" }, { before: page.nextCursor, limit: 2 });
    expect(next.rows.map((row) => row.id)).toEqual(["d09", "d06"]);
    expect(decodeCursor("garbage")).toBeNull();
    expect((await listActivity(db, ACCOUNT, {}, { before: "garbage", limit: 1 })).rows[0]!.id).toBe("d12");
  });

  it("refreshes rows already on screen, ignoring ids from another account", async () => {
    await db.query("update decisions set status = 'applied' where id = 'd12'");
    const rows = await getActivityRows(db, ACCOUNT, ["d12", "d01", "x01", "missing"]);
    expect(rows.map((row) => [row.id, row.status])).toEqual([["d12", "applied"], ["d01", "applied"]]);
  });
});

describe("review queue, failures and counts", () => {
  it("lists what is waiting and what broke for this account only", async () => {
    expect((await listReviewItems(db, ACCOUNT)).map((item) => item.id)).toEqual(["a04"]);
    expect((await listReviewItems(db, OTHER)).map((item) => item.id)).toEqual(["ax1"]);

    await db.query("insert into jobs (type, key, payload, status, attempts, last_error, finished_at) values ('process-message', 'msg:acct_test:m_gone', $1, 'dead', 5, 'mailbox unreachable', now())", [JSON.stringify({ accountId: ACCOUNT, messageId: "m_gone" })]);
    await db.query("insert into jobs (type, key, payload, status, attempts, last_error, finished_at) values ('undo-action', 'undo:a05', $1, 'dead', 5, 'label missing', now())", [JSON.stringify({ actionId: "a05" })]);
    await db.query("insert into jobs (type, key, payload, status, attempts, last_error, finished_at) values ('process-message', 'msg:acct_other:m_x', $1, 'dead', 5, 'not yours', now())", [JSON.stringify({ accountId: OTHER, messageId: "m_x" })]);
    await db.query("insert into jobs (type, key, payload, status) values ('execute-action', 'exec:a04', $1, 'queued')", [JSON.stringify({ actionId: "a04" })]);

    const failures = await listFailures(db, ACCOUNT);
    expect(failures.actions.map((action) => [action.id, action.status, action.subject])).toEqual([["a07", "failed", "Pricing question"]]);
    expect(failures.jobs.map((job) => job.error).sort()).toEqual(["label missing", "mailbox unreachable"]);
    expect(failures.jobs.find((job) => job.type === "undo-action")).toMatchObject({ decision_id: "d05", subject: "Invoice 100% paid", action_type: "archive", attempts: 5 });
    expect(failures.jobs.find((job) => job.type === "process-message")).toMatchObject({ decision_id: null, message_id: "m_gone" });

    expect(await activityCounts(db, ACCOUNT)).toEqual({ review: 1, failures: 3, running: 1 });
    expect(await activityCounts(db, OTHER)).toEqual({ review: 1, failures: 1, running: 0 });
  });

  it("returns the whole story of one email, and nothing for another account's", async () => {
    await db.query("insert into jobs (type, key, payload, status, attempts) values ('process-message', 'msg:acct_test:m_d01', $1, 'done', 2)", [JSON.stringify({ accountId: ACCOUNT, messageId: "m_d01" })]);
    await db.query("insert into jobs (type, key, payload, status, attempts) values ('undo-action', 'undo:a01b', $1, 'done', 1)", [JSON.stringify({ actionId: "a01b" })]);
    const detail = await getDecisionDetail(db, ACCOUNT, "d01");
    expect(detail!.decision).toMatchObject({ subject: "Your receipt #1", rule_name: "receipts", rule_exists: true, source: "static" });
    expect(detail!.actions.map((action) => [action.id, action.has_inverse])).toEqual([["a01a", true], ["a01b", true]]);
    expect(detail!.jobs.map((job) => [job.purpose, job.attempts, job.action_id])).toEqual([["message", 2, null], ["undo", 1, "a01b"]]);
    expect(await getDecisionDetail(db, OTHER, "d01")).toBeNull();
    expect(await getDecisionDetail(db, ACCOUNT, "x01")).toBeNull();
  });
});
