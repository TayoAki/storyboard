import { getMailboxWatch, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as check from "@/app/api/learning/check/route";
import * as decide from "@/app/api/learning/items/[id]/route";
import * as settings from "@/app/api/learning/settings/route";
import * as act from "@/app/api/ingest/sandbox/act/route";
import * as forget from "@/app/api/ingest/sandbox/forget/route";
import { because, describeChange, effect } from "@/components/learning/text";
import { navBadges } from "@/lib/nav-badges";
import { ACCOUNT, addAction, addRule, call, jobsOfType, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => void (db = await setupDb()));
beforeEach(() => reset(db));
afterAll(() => db.close());

/** A suggestion with the evidence for it. */
async function suggested(evidence = 2) {
  const ruleId = await addRule(db, ACCOUNT, "Receipts");
  await db.query("insert into learning_items (id, mail_account_id, kind, rule_id, sender_email, exclude) values ('lrn_1', $1, 'rule', $2, 'shop@x.test', true)", [ACCOUNT, ruleId]);
  await db.query("insert into mailbox_changes (mail_account_id, position, message_id, thread_id, op, made_by, note, item_id, counts) select $1, n::text, 'm' || n, 't' || n, 'unarchive', 'user', 'x', 'lrn_1', true from generate_series(1, $2::int) n", [ACCOUNT, evidence]);
  return ruleId;
}
const choose = (decision: unknown, id = "lrn_1") => call(decide.POST, { params: { id }, body: { decision } });

describe("deciding about a suggestion", () => {
  it("accept, undo and reopen; the sidebar counts what waits", async () => {
    const ruleId = await suggested();
    expect((await navBadges(ACCOUNT, db)).learning).toMatchObject({ count: 1 });
    expect((await choose("accept")).status).toBe(200);
    expect(await db.query("select value, exclude from sender_patterns where rule_id = $1", [ruleId])).toEqual([{ value: "shop@x.test", exclude: true }]);
    expect((await navBadges(ACCOUNT, db)).learning).toMatchObject({ count: 0 });
    expect((await choose("accept")).status).toBe(409);
    expect((await choose("undo")).status).toBe(200);
    expect(await db.query("select 1 from sender_patterns")).toEqual([]);
    expect((await choose("reopen")).status).toBe(200);
    expect((await choose("dismiss")).status).toBe(200);
  });
  it("refuses a decision it does not know, one without enough evidence, and an unknown id", async () => {
    await suggested(1);
    expect((await choose("apply")).status).toBe(400);
    expect((await choose("accept")).status).toBe(409);
    expect((await choose("accept", "lrn_nope")).status).toBe(404);
  });
});

describe("watching", () => {
  it("starts and stops, and learning automatically needs watching", async () => {
    expect((await call(check.POST, { method: "POST" })).status).toBe(409);
    expect((await call(settings.PUT, { method: "PUT", body: { enabled: true } })).status).toBe(400);
    expect((await call(settings.PUT, { method: "PUT", body: { enabled: true, autoLearn: false } })).status).toBe(200);
    expect(await getMailboxWatch(db, ACCOUNT)).toMatchObject({ enabled: true, autoLearn: false });
    expect((await call(check.POST, { method: "POST" })).status).toBe(200);
    expect((await jobsOfType(db, "mailbox-changes")).length).toBeGreaterThan(0);
    await call(settings.PUT, { method: "PUT", body: { enabled: false, autoLearn: true } });
    expect(await getMailboxWatch(db, ACCOUNT)).toMatchObject({ enabled: false, autoLearn: false });
    expect(await getMailboxWatch(db, "acct_other")).toMatchObject({ enabled: false });
    for (const [module, method] of [[settings.PUT, "PUT"], [check.POST, "POST"]] as const) expect((await call(module, { as: "nobody", method })).status).toBe(401);
  });
});

describe("the sandbox's own mail program", () => {
  it("changes the mailbox and leaves no record in the app", async () => {
    const { messageId } = await addAction(db, ACCOUNT, { status: "skipped" });
    const jobs = (await db.query("select count(*)::int as n from jobs"))[0].n;
    expect((await call(act.POST, { body: { messageId, op: "add_label", label: " Receipts " } })).json).toEqual({ ok: true, changed: 1 });
    expect((await call(act.POST, { body: { messageId, op: "add_label", label: "Receipts" } })).json).toEqual({ ok: true, changed: 0 });
    expect((await call(act.POST, { body: { messageId, op: "add_label" } })).json).toEqual({ error: "Enter a label." });
    expect((await call(act.POST, { body: { messageId, op: "delete" } })).status).toBe(400);
    expect((await db.query("select labels from sandbox_messages where id = $1", [messageId]))[0].labels).toEqual(["Receipts"]);
    expect((await db.query("select op, label from sandbox_history"))).toEqual([{ op: "add_label", label: "Receipts" }]);
    expect((await db.query("select count(*)::int as n from jobs"))[0].n).toBe(jobs);
    expect(await db.query("select 1 from mailbox_batches")).toEqual([]);
    expect((await call(forget.POST, { method: "POST" })).status).toBe(200);
    expect(await db.query("select 1 from sandbox_history")).toEqual([]);
  });
  it("only exists for a sandbox mailbox", async () => {
    await db.query("update mail_accounts set provider = 'composio' where id = $1", [ACCOUNT]);
    expect((await call(act.POST, { body: { messageId: "m", op: "archive" } })).status).toBe(400);
    expect((await call(forget.POST, { method: "POST" })).status).toBe(400);
  });
});

it("says what each thing means", () => {
  const rule = { kind: "rule" as const, ruleName: "Receipts", categoryName: null };
  expect(effect({ ...rule, exclude: true })).toBe("Never match “Receipts” for this sender");
  expect(because({ ...rule, exclude: false, evidence: 1 })).toBe("You added the rule’s label yourself in one conversation.");
  expect(because({ ...rule, kind: "cold", exclude: true, evidence: 2 })).toContain("cold-email filter did in 2 conversations");
  expect([{ op: "add_label", label: "A" }, { op: "remove_label", label: "A" }, { op: "unmark_spam", label: null }].map(describeChange)).toEqual(["Label “A” added", "Label “A” taken off", "Taken out of spam"]);
});
