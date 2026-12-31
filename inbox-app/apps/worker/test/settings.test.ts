import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_ACCOUNT_SETTINGS, deleteAccountData, discoverAccountTables, exportAccountData, getAccountSettings, getOnboarding,
  loadEngineSettings, needsOnboarding, REDACTED, runUntilEmpty, sampleStatus, saveOnboarding, SettingsError, tokensUsedToday,
  updateAccountSettings, type Db,
} from "@app/db";
import { ACCOUNT, addRule, deliver, engineFor, fakePlanner, handlersFor, reset, setupDb } from "./harness";

const OTHER = "acct_other";
let db: Db;

beforeAll(async () => {
  db = await setupDb();
  // Stand-ins for tables another feature might add: one with the usual column,
  // one reachable only through a foreign key, one holding a credential.
  await db.query(`
    create table feature_notes (id serial primary key, mail_account_id text not null references mail_accounts(id), note text not null);
    create table feature_note_tags (id serial primary key, note_id int not null references feature_notes(id), tag text not null);
    create table feature_connections (mail_account_id text primary key references mail_accounts(id), access_token_enc text, scope text);
  `);
});
afterAll(async () => {
  await db.query("drop table feature_note_tags, feature_notes, feature_connections");
  await db.close();
});

beforeEach(async () => {
  await db.query("truncate feature_note_tags, feature_notes, feature_connections");
  await reset(db);
  await db.query("insert into users (id, email) values ('user_other', 'other@elsewhere.test')");
  await db.query("insert into mail_accounts (id, user_id, provider, email) values ($1, 'user_other', 'sandbox', 'other@elsewhere.test')", [OTHER]);
});

async function expectIssue(patch: Parameters<typeof updateAccountSettings>[2], field: string) {
  const error = await updateAccountSettings(db, ACCOUNT, patch).catch((e) => e);
  expect(error).toBeInstanceOf(SettingsError);
  expect(Object.keys((error as SettingsError).issues)).toEqual([field]);
}

/** Give an account a rule, a processed email, settings, onboarding progress and rows in the stand-in feature tables. */
async function seedAccount(account: string, tag: string) {
  await db.query(
    `insert into rules (id, mail_account_id, name, conditions, actions) values ($1, $2, 'Receipts', '{"subject":"receipt"}', '[{"type":"label","params":{"label":"Receipts"}}]')`,
    [`rule_${tag}`, account],
  );
  await db.query("insert into sender_patterns (id, mail_account_id, rule_id, field, value) values ($1, $2, $3, 'from', 'a@b.test')", [`pat_${tag}`, account, `rule_${tag}`]);
  await db.query(
    `insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, rule_id, reason, status, tokens_in, tokens_out)
     values ($1, $2, $3, 't1', 'shop@x.test', 'Your receipt', $4, 'Subject matched', 'applied', 120, 30)`,
    [`dec_${tag}`, account, `m_${tag}`, `rule_${tag}`],
  );
  await db.query("insert into actions_log (id, decision_id, position, type, tier, status, policy_reason) values ($1, $2, 0, 'label', 1, 'applied', 'Reversible action')", [`act_${tag}`, `dec_${tag}`]);
  await db.query("insert into leads_contacted (mail_account_id, email, action_id) values ($1, 'dana@acme.test', $2)", [account, `act_${tag}`]);
  await db.query("insert into inbound_events (mail_account_id, provider, provider_event_id, payload) values ($1, 'sandbox', $2, '{}')", [account, `evt_${tag}`]);
  await db.query(
    `insert into sandbox_messages (id, mail_account_id, thread_id, kind, from_email, to_email, subject, body) values ($1, $2, 't1', 'inbound', 'shop@x.test', 'me@x.test', 'Your receipt', 'Total 42')`,
    [`m_${tag}`, account],
  );
  await db.query("insert into jobs (type, key, payload, status) values ('process-message', $1, $2, 'done')", [`msg:${account}:m_${tag}`, JSON.stringify({ accountId: account, messageId: `m_${tag}` })]);
  await updateAccountSettings(db, account, { displayName: `Name ${tag}`, confidenceThreshold: 0.8 });
  await saveOnboarding(db, account, { step: "rules" });
  const [note] = await db.query("insert into feature_notes (mail_account_id, note) values ($1, $2) returning id", [account, `note ${tag}`]);
  await db.query("insert into feature_note_tags (note_id, tag) values ($1, $2)", [note.id, `tag ${tag}`]);
  await db.query("insert into feature_connections (mail_account_id, access_token_enc, scope) values ($1, 'super-secret', 'mail.read')", [account]);
}

// Other features add their own account tables, so assert these are covered rather than that they are the only ones.
const ALL_TABLES = [
  "account_settings", "actions_log", "decisions", "feature_connections", "feature_note_tags", "feature_notes", "inbound_events",
  "jobs", "leads_contacted", "onboarding_progress", "rule_versions", "rules", "sandbox_messages", "sender_patterns",
];

describe("account settings", () => {
  it("returns defaults when nothing was saved", async () => {
    const settings = await getAccountSettings(db, ACCOUNT);
    expect(settings).toEqual(DEFAULT_ACCOUNT_SETTINGS);
    expect(settings).toMatchObject({ confidenceThreshold: 0.7, classifyModel: null, draftModel: null, dailyTokenBudget: null, timezone: "UTC", displayName: null });
    expect(await db.query("select 1 from account_settings")).toHaveLength(0); // reading does not write
  });

  it("saves a partial update and keeps the other fields", async () => {
    const first = await updateAccountSettings(db, ACCOUNT, { displayName: "  Dana  ", timezone: "Europe/Berlin", confidenceThreshold: 0.85 });
    expect(first).toMatchObject({ displayName: "Dana", timezone: "Europe/Berlin", confidenceThreshold: 0.85 });
    expect(first.updatedAt).toBeInstanceOf(Date);

    const second = await updateAccountSettings(db, ACCOUNT, { classifyModel: "openai/gpt-4o-mini", dailyTokenBudget: 200000 });
    expect(second).toMatchObject({ displayName: "Dana", timezone: "Europe/Berlin", confidenceThreshold: 0.85, classifyModel: "openai/gpt-4o-mini", draftModel: null, dailyTokenBudget: 200000 });
    expect(await getAccountSettings(db, ACCOUNT)).toEqual(second);
    expect(await getAccountSettings(db, OTHER)).toEqual(DEFAULT_ACCOUNT_SETTINGS);
  });

  it("clears optional values with null or empty text", async () => {
    await updateAccountSettings(db, ACCOUNT, { displayName: "Dana", classifyModel: "a/b", draftModel: "c/d", dailyTokenBudget: 5000 });
    const cleared = await updateAccountSettings(db, ACCOUNT, { displayName: "", classifyModel: "", draftModel: null, dailyTokenBudget: null });
    expect(cleared).toMatchObject({ displayName: null, classifyModel: null, draftModel: null, dailyTokenBudget: null });
  });

  it("rejects values outside the limits and saves nothing", async () => {
    await expectIssue({ confidenceThreshold: 0.2 }, "confidenceThreshold");
    await expectIssue({ confidenceThreshold: 0.99 }, "confidenceThreshold");
    await expectIssue({ confidenceThreshold: Number.NaN }, "confidenceThreshold");
    await expectIssue({ timezone: "Mars/Olympus" }, "timezone");
    await expectIssue({ classifyModel: "model with spaces; drop table" }, "classifyModel");
    await expectIssue({ draftModel: "x".repeat(101) }, "draftModel");
    await expectIssue({ dailyTokenBudget: 10 }, "dailyTokenBudget");
    await expectIssue({ dailyTokenBudget: 1500.5 }, "dailyTokenBudget");
    await expectIssue({ displayName: "x".repeat(81) }, "displayName");
    // One bad field rejects the whole update.
    await expectIssue({ displayName: "Fine", confidenceThreshold: 2 }, "confidenceThreshold");
    expect(await db.query("select 1 from account_settings")).toHaveLength(0);
  });

  it("accepts the edges of the threshold range", async () => {
    expect((await updateAccountSettings(db, ACCOUNT, { confidenceThreshold: 0.5 })).confidenceThreshold).toBe(0.5);
    expect((await updateAccountSettings(db, ACCOUNT, { confidenceThreshold: 0.95 })).confidenceThreshold).toBe(0.95);
  });

  it("gives the worker one resolved view: saved values, deployment models as fallback, and budget state", async () => {
    const deployment = { classifyModel: "deploy/classify", draftModel: "deploy/draft" };
    expect(await loadEngineSettings(db, ACCOUNT, deployment)).toEqual({
      confidenceThreshold: 0.7, classifyModel: "deploy/classify", draftModel: "deploy/draft", dailyTokenBudget: null, tokensUsedToday: 0, overBudget: false, overBudgetWhy: null, auto: null,
    });

    await seedAccount(ACCOUNT, "a"); // 150 tokens today
    await seedAccount(OTHER, "b");
    await db.query(
      `insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status, tokens_in, tokens_out, created_at)
       values ('dec_old', $1, 'm_old', 't', 'x@y.test', 'Old', 'r', 'no_match', 9000, 0, now() - interval '3 days')`,
      [ACCOUNT],
    );
    expect(await tokensUsedToday(db, ACCOUNT, "UTC")).toBe(150);
    // Other features spend the same budget.
    await db.query("insert into drafting_playground_runs (id, mail_account_id, tokens_in, tokens_out) values ('pg', $1, 20, 5)", [ACCOUNT]);
    expect(await tokensUsedToday(db, ACCOUNT, "UTC")).toBe(175);
    await db.query("delete from drafting_playground_runs");

    await updateAccountSettings(db, ACCOUNT, { draftModel: "mine/draft", dailyTokenBudget: 1000 });
    expect(await loadEngineSettings(db, ACCOUNT, deployment)).toMatchObject({ confidenceThreshold: 0.8, classifyModel: "deploy/classify", draftModel: "mine/draft", tokensUsedToday: 150, overBudget: false, overBudgetWhy: null });
    await db.query("update decisions set tokens_in = 2000 where id = 'dec_a'");
    expect((await loadEngineSettings(db, ACCOUNT, deployment)).overBudget).toBe(true);
  });
});

describe("export my data", () => {
  it("finds every table that holds account rows, including ones added by other features", async () => {
    const tables = (await discoverAccountTables(db)).map((entry) => entry.table);
    expect([...tables, "jobs"].sort()).toEqual(expect.arrayContaining(ALL_TABLES));
    // Children come before the tables they point at, so rows can be deleted in this order.
    expect(tables.indexOf("feature_note_tags")).toBeLessThan(tables.indexOf("feature_notes"));
    expect(tables.indexOf("actions_log")).toBeLessThan(tables.indexOf("decisions"));
    expect(tables.indexOf("sender_patterns")).toBeLessThan(tables.indexOf("rules"));
  });

  it("exports every row of the account and none of another account's", async () => {
    await seedAccount(ACCOUNT, "a");
    await seedAccount(OTHER, "b");
    const data = (await exportAccountData(db, ACCOUNT))!;

    expect(data.account).toMatchObject({ id: ACCOUNT, provider: "sandbox" });
    expect(data.user).toMatchObject({ id: "user_test" });
    expect(Object.keys(data.tables).sort()).toEqual(expect.arrayContaining(ALL_TABLES));
    for (const table of ALL_TABLES) expect(data.tables[table], table).toHaveLength(1);

    expect(data.tables.rules![0]).toMatchObject({ id: "rule_a", name: "Receipts" });
    expect(data.tables.actions_log![0]).toMatchObject({ id: "act_a", decision_id: "dec_a" }); // reached through decisions
    expect(data.tables.feature_notes![0]).toMatchObject({ note: "note a" });
    expect(data.tables.feature_note_tags![0]).toMatchObject({ tag: "tag a" }); // reached through feature_notes
    expect(data.tables.account_settings![0]).toMatchObject({ display_name: "Name a" });
    expect(data.tables.jobs![0]).toMatchObject({ key: `msg:${ACCOUNT}:m_a` });
    expect(data.sources.feature_note_tags).toBe("note_id -> feature_notes.id");

    // Credentials are never written to the file.
    expect(data.tables.feature_connections![0]).toMatchObject({ access_token_enc: REDACTED, scope: "mail.read" });
    const text = JSON.stringify(data);
    expect(text).not.toContain("super-secret");
    for (const leaked of ["rule_b", "dec_b", "act_b", "note b", "tag b", "Name b", OTHER]) expect(text, leaked).not.toContain(leaked);
    expect(JSON.parse(text).tables.decisions[0].created_at).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  it("lists empty tables too, and returns null for an unknown account", async () => {
    const data = (await exportAccountData(db, ACCOUNT))!;
    expect(Object.keys(data.tables).sort()).toEqual(expect.arrayContaining(ALL_TABLES));
    expect(Object.values(data.tables).every((rows) => rows.length === 0)).toBe(true);
    expect(await exportAccountData(db, "acct_missing")).toBeNull();
  });
});

describe("delete my data", () => {
  it("removes the account's rows, leaves a clean first-run state and does not touch another account", async () => {
    await seedAccount(ACCOUNT, "a");
    await seedAccount(OTHER, "b");
    const before = (await exportAccountData(db, OTHER))!;

    const result = await deleteAccountData(db, ACCOUNT);
    expect(Object.keys(result.deleted).sort()).toEqual(expect.arrayContaining(ALL_TABLES));
    expect(result.total).toBe(ALL_TABLES.length);

    const after = (await exportAccountData(db, ACCOUNT))!;
    expect(after.account).toMatchObject({ id: ACCOUNT }); // the mailbox itself stays, so the user can start again
    for (const table of ALL_TABLES) expect(after.tables[table], table).toHaveLength(0);
    expect(await getAccountSettings(db, ACCOUNT)).toEqual(DEFAULT_ACCOUNT_SETTINGS);
    expect(await getOnboarding(db, ACCOUNT)).toEqual({ step: "welcome", sampleMessageId: null, completedAt: null, skippedAt: null });
    expect(await needsOnboarding(db, ACCOUNT)).toBe(true);

    const other = (await exportAccountData(db, OTHER))!;
    expect({ ...other, exportedAt: "" }).toEqual({ ...before, exportedAt: "" });
    expect(await needsOnboarding(db, OTHER)).toBe(false);
  });

  it("deletes nothing when one table cannot be cleared", async () => {
    await seedAccount(ACCOUNT, "a");
    // A table the discovery cannot see through (two-column key) that blocks deleting a rule.
    await db.query(`create table feature_blocker (a text, b text, rule_id text, rule_name text, foreign key (rule_id) references rules(id))`);
    await db.query("alter table feature_blocker drop constraint feature_blocker_rule_id_fkey");
    await db.query("alter table rules add constraint rules_id_name unique (id, name)");
    await db.query("alter table feature_blocker add foreign key (rule_id, rule_name) references rules(id, name)");
    await db.query("insert into feature_blocker (rule_id, rule_name) values ('rule_a', 'Receipts')");
    try {
      await expect(deleteAccountData(db, ACCOUNT)).rejects.toThrow();
      const data = (await exportAccountData(db, ACCOUNT))!;
      for (const table of ALL_TABLES) expect(data.tables[table], table).toHaveLength(1);
    } finally {
      await db.query("drop table feature_blocker");
      await db.query("alter table rules drop constraint rules_id_name");
    }
  });
});

describe("onboarding progress", () => {
  it("starts at the welcome step and is needed while there are no rules", async () => {
    expect(await getOnboarding(db, ACCOUNT)).toEqual({ step: "welcome", sampleMessageId: null, completedAt: null, skippedAt: null });
    expect(await needsOnboarding(db, ACCOUNT)).toBe(true);
  });

  it("persists the step and the sample email per account", async () => {
    await saveOnboarding(db, ACCOUNT, { step: "rules" });
    await saveOnboarding(db, ACCOUNT, { step: "sample", sampleMessageId: "sbx_1" });
    expect(await getOnboarding(db, ACCOUNT)).toMatchObject({ step: "sample", sampleMessageId: "sbx_1", completedAt: null });
    await saveOnboarding(db, ACCOUNT, { step: "mailbox" }); // going back keeps the sample
    expect(await getOnboarding(db, ACCOUNT)).toMatchObject({ step: "mailbox", sampleMessageId: "sbx_1" });
    expect((await getOnboarding(db, OTHER)).step).toBe("welcome");
    await expect(saveOnboarding(db, ACCOUNT, { step: "nonsense" as any })).rejects.toThrow();
  });

  it("is no longer needed once finished, skipped, or once a rule exists; and can be reopened", async () => {
    await saveOnboarding(db, ACCOUNT, { skipped: true });
    expect(await needsOnboarding(db, ACCOUNT)).toBe(false);
    expect((await getOnboarding(db, ACCOUNT)).skippedAt).toBeInstanceOf(Date);

    const done = await saveOnboarding(db, ACCOUNT, { completed: true });
    expect(done.step).toBe("done");
    expect(done.completedAt).toBeInstanceOf(Date);

    const reopened = await saveOnboarding(db, ACCOUNT, { completed: false, step: "welcome" });
    expect(reopened).toMatchObject({ step: "welcome", completedAt: null, skippedAt: null });
    expect(await needsOnboarding(db, ACCOUNT)).toBe(true);

    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });
    expect(await needsOnboarding(db, ACCOUNT)).toBe(false);
  });
});

describe("sample email status", () => {
  it("reports unknown for a message that was never delivered", async () => {
    expect((await sampleStatus(db, ACCOUNT, "nope")).state).toBe("unknown");
  });

  it("waits briefly, then says no worker is running, then shows the result once a worker runs", async () => {
    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }] });
    const id = await deliver(db, { from: "shop@x.test", subject: "Your receipt", body: "Total 42" });
    expect((await sampleStatus(db, ACCOUNT, id)).state).toBe("waiting");

    await db.query("update jobs set created_at = now() - interval '30 seconds', run_at = now() - interval '30 seconds'");
    const stuck = await sampleStatus(db, ACCOUNT, id);
    expect(stuck.state).toBe("no_worker");
    expect(stuck.waitedSeconds).toBeGreaterThanOrEqual(30);

    // A worker that is alive but busy with another job is not "no worker".
    await db.query("insert into jobs (type, key, status, locked_at) values ('other', 'busy-1', 'running', now())");
    expect((await sampleStatus(db, ACCOUNT, id)).state).toBe("waiting");
    await db.query("delete from jobs where key = 'busy-1'");

    await runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner())));
    const done = await sampleStatus(db, ACCOUNT, id);
    expect(done.state).toBe("done");
    expect(done.decision).toMatchObject({ status: "applied", ruleName: "Receipts", source: "static" });
    expect(done.decision!.actions.map((a) => [a.type, a.status])).toEqual([["label", "applied"], ["archive", "applied"]]);
    expect((await sampleStatus(db, OTHER, id)).state).toBe("unknown"); // another account cannot read it
  });

  it("reports a retry and a final failure with the error", async () => {
    const id = await deliver(db, { from: "shop@x.test", subject: "Hello", body: "Hi" });
    await db.query("update jobs set attempts = 1, last_error = 'mailbox unreachable'");
    expect(await sampleStatus(db, ACCOUNT, id)).toMatchObject({ state: "retrying", error: "mailbox unreachable" });
    await db.query("update jobs set status = 'dead'");
    expect(await sampleStatus(db, ACCOUNT, id)).toMatchObject({ state: "failed", error: "mailbox unreachable" });
  });
});
