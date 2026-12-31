import { createSandboxStore, getAccountSettings, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as erase } from "@/app/api/account/delete/route";
import { GET as exportData } from "@/app/api/account/export/route";
import { POST as ingest } from "@/app/api/ingest/sandbox/route";
import { GET as badges } from "@/app/api/nav/badges/route";
import { GET as readSettings, PATCH as saveSettings } from "@/app/api/settings/route";
import { navBadges, type Counter } from "@/lib/nav-badges";
import { ACCOUNT, OTHER, addAction, addRule, call, jobsOfType, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

describe("PATCH /api/settings", () => {
  it("refuses unknown fields, wrong types and values outside the limits", async () => {
    for (const body of [{ nonsense: 1 }, { confidenceThreshold: "high" }, { timezone: 5 }]) {
      expect((await call(saveSettings, { method: "PATCH", body })).status).toBe(400);
    }
    expect((await call(saveSettings, { method: "PATCH", raw: "nope" })).status).toBe(400);
    const outside = await call(saveSettings, { method: "PATCH", body: { confidenceThreshold: 0.2, dailyTokenBudget: 5 } });
    expect(outside.status).toBe(400);
    expect(Object.keys(outside.json.issues).sort()).toEqual(["confidenceThreshold", "dailyTokenBudget"]);
    expect((await getAccountSettings(db, ACCOUNT)).confidenceThreshold).toBe(0.7);
  });

  it("saves part of the settings for this account only", async () => {
    const result = await call(saveSettings, { method: "PATCH", body: { displayName: "  Ana  ", confidenceThreshold: 0.8, dailyTokenBudget: 20000 } });
    expect(result.status).toBe(200);
    expect(result.json.settings).toMatchObject({ displayName: "Ana", confidenceThreshold: 0.8, dailyTokenBudget: 20000, timezone: "UTC" });
    expect((await call(readSettings)).json.settings).toMatchObject({ displayName: "Ana", confidenceThreshold: 0.8 });
    expect(await getAccountSettings(db, OTHER)).toMatchObject({ displayName: null, confidenceThreshold: 0.7 });
  });
});

describe("GET /api/account/export", () => {
  it("is a download holding this account's rows and none of another account's", async () => {
    await addRule(db, ACCOUNT, "Mine");
    await addRule(db, OTHER, "Theirs");
    await addAction(db, ACCOUNT);
    await addAction(db, OTHER);
    const result = await call(exportData);
    expect(result.status).toBe(200);
    expect(result.headers.get("content-disposition")).toMatch(/^attachment; filename="inbox-app-export-\d{4}-\d{2}-\d{2}\.json"$/);
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(result.json.tables.rules.map((rule: { name: string }) => rule.name)).toEqual(["Mine"]);
    expect(result.json.tables.decisions).toHaveLength(1);
    expect(result.text).not.toContain("Theirs");
    expect(result.text).not.toContain(OTHER);
  });
});

describe("POST /api/account/delete", () => {
  it("does nothing without the exact phrase", async () => {
    await addRule(db, ACCOUNT, "Mine");
    for (const body of [{}, { confirm: "yes" }, { confirm: "delete" }, { confirm: 1 }]) {
      const result = await call(erase, { body });
      expect(result.status).toBe(400);
      expect(result.json.error).toMatch(/delete my data/);
    }
    expect(await db.query("select 1 from rules where mail_account_id = $1", [ACCOUNT])).toHaveLength(1);
  });

  it("removes this account's data and leaves the other account whole", async () => {
    await addRule(db, ACCOUNT, "Mine");
    await addAction(db, ACCOUNT);
    await addRule(db, OTHER, "Theirs");
    const theirs = await addAction(db, OTHER);
    const result = await call(erase, { body: { confirm: " Delete My Data " } });
    expect(result.status).toBe(200);
    expect(result.json.ok).toBe(true);
    expect(result.json.total).toBeGreaterThan(0);
    for (const table of ["rules", "decisions", "sandbox_messages"]) {
      expect(await db.query(`select 1 from ${table} where mail_account_id = $1`, [ACCOUNT])).toHaveLength(0);
      expect((await db.query(`select 1 from ${table} where mail_account_id = $1`, [OTHER])).length).toBeGreaterThan(0);
    }
    expect(await db.query("select 1 from actions_log where id = $1", [theirs.actionId])).toHaveLength(1);
    // The mailbox connection itself stays until sign-in exists.
    expect(await db.query("select 1 from mail_accounts where id = $1", [ACCOUNT])).toHaveLength(1);
  });
});

describe("POST /api/ingest/sandbox", () => {
  const email = { from: "Billing@Shop.test", subject: "Your receipt", body: "Thanks for your order." };

  it("refuses an email that is not well formed", async () => {
    for (const body of [{}, { ...email, from: "nobody" }, { ...email, subject: "" }, { ...email, body: "x".repeat(20001) }, { ...email, authPass: "yes" }]) {
      const result = await call(ingest, { body });
      expect(result.status).toBe(400);
      expect(result.json.error).toBe("Invalid email");
    }
    expect(await db.query("select 1 from sandbox_messages")).toHaveLength(0);
    expect(await db.query("select 1 from jobs")).toHaveLength(0);
  });

  it("delivers to this account's mailbox and queues it for processing", async () => {
    const result = await call(ingest, { body: email });
    expect(result.status).toBe(200);
    const stored = await createSandboxStore(db, ACCOUNT).get(result.json.messageId);
    expect(stored).toMatchObject({ fromEmail: "billing@shop.test", subject: "Your receipt", kind: "inbound", authPass: true });
    expect(await createSandboxStore(db, OTHER).get(result.json.messageId)).toBeNull();
    expect(await db.query("select 1 from inbound_events where mail_account_id = $1", [ACCOUNT])).toHaveLength(1);
    expect(await db.query("select 1 from inbound_events where mail_account_id = $1", [OTHER])).toHaveLength(0);
    expect((await db.query("select 1 from jobs")).length).toBe(1);
  });

  it("refuses when the account is a real mailbox", async () => {
    await reset(db, "composio");
    const result = await call(ingest, { body: email });
    expect(result.status).toBe(400);
    expect(result.json.error).toMatch(/not a sandbox/);
    expect(await db.query("select 1 from sandbox_messages")).toHaveLength(0);
  });
});

describe("nav badges", () => {
  it("counts what is waiting, failed and unanswered for this account only", async () => {
    await addAction(db, ACCOUNT);
    await addAction(db, ACCOUNT);
    await addAction(db, ACCOUNT, { status: "failed" });
    await addAction(db, ACCOUNT, { status: "applied" });
    await addAction(db, OTHER);
    await addAction(db, OTHER, { status: "failed" });
    const thread = (id: string, account: string, state: string, snoozed: string | null) =>
      db.query(
        `insert into reply_threads (id, mail_account_id, thread_id, state, contact_email, subject, since, snoozed_until, last_message_id, last_message_at)
         values ($1, $2, $1, $3, 'ana@client.test', 'Question', now(), $4, 'm1', now())`,
        [id, account, state, snoozed],
      );
    await thread("rt1", ACCOUNT, "needs_reply", null);
    await thread("rt2", ACCOUNT, "needs_reply", new Date(Date.now() + 86_400_000).toISOString()); // snoozed: not counted
    await thread("rt3", ACCOUNT, "waiting", null);
    await thread("rt4", OTHER, "needs_reply", null);
    const result = await navBadges(ACCOUNT, db);
    expect(result.review).toEqual({ count: 2, label: "waiting for your approval", tone: "warn" });
    expect(result.failures?.count).toBe(1);
    expect(result.replies?.count).toBe(1);
    expect((await call(badges)).json.badges).toEqual(result);
  });

  it("counts a dead job as a failure", async () => {
    await db.query("insert into jobs (type, key, payload, status) values ('process-message', 'k1', $1, 'dead'), ('process-message', 'k2', $2, 'dead')", [JSON.stringify({ accountId: ACCOUNT }), JSON.stringify({ accountId: OTHER })]);
    expect((await navBadges(ACCOUNT, db)).failures?.count).toBe(1);
    expect(await jobsOfType(db, "process-message")).toHaveLength(2);
  });

  it("leaves out a counter that fails and still returns the others", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const counters: Record<string, Counter> = {
      good: { label: "fine", tone: "info", count: async () => 4 },
      broken: { label: "broken", tone: "bad", count: async () => { throw new Error("relation does not exist"); } },
      odd: { label: "odd", tone: "warn", count: async () => Number.NaN },
      negative: { label: "negative", tone: "warn", count: async () => -3 },
    };
    expect(await navBadges(ACCOUNT, db, counters)).toEqual({ good: { count: 4, label: "fine", tone: "info" }, negative: { count: 0, label: "negative", tone: "warn" } });
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });
});
