import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { clearTestSchema, createDb, handledSince, migrate, type Db } from "../src";

let db: Db;
beforeAll(async () => {
  db = createDb(process.env.TEST_DATABASE_URL ?? "postgres://inbox:inbox@localhost:5432/inbox_test");
  await clearTestSchema(db);
  await migrate(db);
});
afterAll(() => db.close());
beforeEach(async () => {
  await db.query("delete from users");
  await db.query("insert into users (id, email) values ('u', 'me@x.test')");
  await db.query("insert into mail_accounts (id, user_id, provider, email) values ('a', 'u', 'sandbox', 'me@x.test'), ('b', 'u', 'sandbox', 'you@x.test')");
});

async function decided(id: string, rule: string | null, status: string, options: { account?: string; age?: string; inverse?: boolean } = {}) {
  await db.query(
    `insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, rule_name, source, reason, status, created_at) values ($1, $2, $1, $1, 'x@y.test', 's', $3, 'static', 'r', 'applied', now() - $4::interval)`,
    [id, options.account ?? "a", rule, options.age ?? "1 hour"],
  );
  if (rule) await db.query("insert into actions_log (id, decision_id, position, type, tier, status, policy_reason, inverse) values ($1, $1, 0, 'label', 1, $2, 'p', $3)", [id, status, options.inverse === false ? null : "{}"]);
}

it("counts what was really done, by rule, in one mailbox and since the moment given", async () => {
  await decided("1", "Receipts", "applied");
  await decided("2", "Receipts", "applied", { inverse: false });
  await decided("3", "News", "applied");
  await decided("4", "Questions", "awaiting_approval");
  await decided("5", null, "");
  await decided("6", "Receipts", "applied", { age: "3 days" });
  await decided("7", "Receipts", "applied", { account: "b" });
  expect(await handledSince(db, "a", new Date(Date.now() - 86_400_000))).toEqual({
    looked: 5, emails: 3, rules: [{ ruleId: null, ruleName: "Receipts", emails: 2, undoable: 1 }, { ruleId: null, ruleName: "News", emails: 1, undoable: 1 }],
  });
});
