import { STARTER_IDS } from "@app/core";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { clearTestSchema, createDb, getOnboarding, listMailTabs, listRules, migrate, setUpStarters, type Db } from "../src";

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
  await db.query("insert into mail_accounts (id, user_id, provider, email) values ('a', 'u', 'sandbox', 'me@x.test')");
});
const names = async () => (await listRules(db, "a")).map((rule) => rule.name);
const all = { templates: [...STARTER_IDS], cold: true };

it("turns on the usual rules in order, with the cold filter above the one the AI decides, tabs and a try-out", async () => {
  const result = await setUpStarters(db, "a", all);
  expect(await names()).toEqual(["Security alerts", "Receipts", "Calendar invites", "Newsletters", "Cold email", "Questions that need a reply"]);
  expect(result.added).toHaveLength(6);
  expect((await listMailTabs(db, "a")).map((tab) => tab.name)).toEqual(["Needs reply", "Newsletters", "Receipts"]);
  expect((await db.query("select kind, rule_scope, message_limit from lab_runs where id = $1", [result.runId]))[0]).toEqual({ kind: "recent", rule_scope: "all", message_limit: 50 });
  expect((await getOnboarding(db, "a")).step).toBe("sample");
});

it("lets none of them send or delete", async () => {
  await setUpStarters(db, "a", all);
  const types = new Set((await listRules(db, "a")).flatMap((rule) => rule.actions.map((action) => action.type)));
  expect([...types].sort()).toEqual(["archive", "draft_reply", "label", "star"]);
});

it("adds only what is missing when pressed again, and only what was chosen", async () => {
  await setUpStarters(db, "a", { templates: ["receipts"], cold: false });
  expect(await names()).toEqual(["Receipts"]);
  expect((await listMailTabs(db, "a")).map((tab) => tab.name)).toEqual(["Receipts"]);
  expect((await setUpStarters(db, "a", { templates: ["receipts", "security"], cold: false })).added).toEqual(["Security alerts"]);
  expect((await setUpStarters(db, "a", { templates: ["social", "lead-source"], cold: false })).added).toEqual(["Social network updates"]);
  expect(await listMailTabs(db, "a")).toHaveLength(1);
});
