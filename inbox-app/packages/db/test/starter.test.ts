import { SETUP_CATEGORIES, SETUP_ROLES, SUGGESTED_CATEGORIES, suggestedFor } from "@app/core";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { clearTestSchema, createDb, currentChoices, draftsReplies, getOnboarding, listMailTabs, listRules, migrate, saveOnboarding, setUpCategories, setUpDrafts, updateRule, type Db } from "../src";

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
const rules = () => listRules(db, "a");
const names = async () => (await rules()).map((rule) => rule.name);
const does = async (name: string) => (await rules()).find((rule) => rule.name === name)!.actions.map((action) => action.type);
const usual = Object.fromEntries(SETUP_CATEGORIES.map((category) => [category.id, category.start]));

it("turns the usual answers into rules, in an order in which each gets its own mail", async () => {
  expect(currentChoices([], "a", false)).toMatchObject(usual);
  const { added } = await setUpCategories(db, "a", usual);
  expect(await names()).toEqual(["Security alerts", "Receipts", "Calendar invites", "Team tool notifications", "Marketing", "Newsletters", "Cold email", "Questions that need a reply"]);
  expect(added).toHaveLength(8);
  expect((await listMailTabs(db, "a")).map((tab) => tab.name).sort()).toEqual(["Needs reply", "Newsletters", "Receipts"]);
  expect([await does("Newsletters"), await does("Marketing"), await does("Cold email"), await does("Security alerts")]).toEqual([["label"], ["label", "archive"], ["label", "archive"], ["label", "star"]]);
  expect(currentChoices(await rules(), "a", true)).toMatchObject(usual);
});

it("writes drafts only after a yes, and a no takes them away again", async () => {
  expect(draftsReplies(await rules())).toBeNull();
  expect(await setUpDrafts(db, "a", true)).toBe(false);
  await setUpCategories(db, "a", usual);
  expect(draftsReplies(await rules())).toBe(false);
  expect(await setUpDrafts(db, "a", true)).toBe(true);
  expect(await does("Questions that need a reply")).toEqual(["label", "draft_reply"]);
  await setUpCategories(db, "a", usual);
  expect(draftsReplies(await rules())).toBe(true);
  await setUpDrafts(db, "a", false);
  expect(await does("Questions that need a reply")).toEqual(["label"]);
});

it("changes only the archiving of a rule that is there, turns it off for “do nothing”, and is safe to repeat", async () => {
  await setUpCategories(db, "a", usual);
  const [receipts] = (await rules()).filter((rule) => rule.name === "Receipts");
  await updateRule(db, "a", receipts!.id, { ...receipts!, conditions: { subject: "my own words" }, actions: [{ type: "label", params: { label: "Tax" } }] });
  expect((await setUpCategories(db, "a", { receipts: "archive", newsletters: "none", cold: "label" })).added).toEqual([]);
  const after = (await rules()).find((rule) => rule.name === "Receipts")!;
  expect(after).toMatchObject({ conditions: { subject: "my own words" }, actions: [{ type: "label", params: { label: "Tax" } }, { type: "archive" }] });
  expect(currentChoices(await rules(), "a", true)).toMatchObject({ receipts: "archive", newsletters: "none", cold: "label", marketing: "archive" });
  await setUpCategories(db, "a", { newsletters: "label", cold: "none" });
  expect(currentChoices(await rules(), "a", true)).toMatchObject({ newsletters: "label", cold: "none" });
  expect(await names()).toHaveLength(8);
});

it("puts a category that is added later in its place, and leaves the others where they are", async () => {
  await setUpCategories(db, "a", { newsletters: "label", reply: "label", receipts: "none" });
  expect(await names()).toEqual(["Newsletters", "Questions that need a reply"]);
  expect(currentChoices(await rules(), "a", true).receipts).toBe("none");
  await setUpCategories(db, "a", { marketing: "archive", security: "label", urgent: "label" });
  expect(await names()).toEqual(["Security alerts", "Marketing", "Newsletters", "Questions that need a reply", "Urgent"]);
});

it("lets none of them send or delete", async () => {
  await setUpCategories(db, "a", { ...usual, ...Object.fromEntries(SUGGESTED_CATEGORIES.map((category) => [category.id, "archive" as const])) });
  await setUpDrafts(db, "a", true);
  const types = new Set((await rules()).flatMap((rule) => rule.actions.map((action) => action.type)));
  expect([...types].sort()).toEqual(["archive", "draft_reply", "label", "star"]);
  expect((await rules()).every((rule) => rule.trustLevel === "auto_reversible")).toBe(true);
});

it("has something to offer everyone, and remembers what they do", async () => {
  for (const role of SETUP_ROLES) expect(suggestedFor(role.id).filter(Boolean), role.id).toHaveLength(role.suggested.length);
  expect(suggestedFor(null)).toEqual([]);
  await saveOnboarding(db, "a", { role: "founder", step: "categories" });
  expect(await saveOnboarding(db, "a", { step: "replies" })).toMatchObject({ role: "founder", step: "replies" });
  await db.query("update onboarding_progress set step = 'rules'"); // the name of a step in the version before
  expect((await getOnboarding(db, "a")).step).toBe("categories");
});
