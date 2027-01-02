import { createSandboxStore, fillSandboxWithSamples, getAccount, listMailThreads, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { ACCOUNT, OWNER, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => void (db = await setupDb()));
beforeEach(() => reset(db));
afterAll(() => db.close());

const put = (id: string, fromEmail: string, more: object = {}) => createSandboxStore(db, ACCOUNT).insert({
  id, threadId: `t_${id}`, kind: "inbound", fromName: null, fromEmail, toEmail: OWNER, subject: id, body: "B", labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date(), ...more,
});
const quiet = async () => (await listMailThreads(db, (await getAccount(db, ACCOUNT))!, { view: "inbox" })).threads.filter((thread) => thread.quiet).map((thread) => thread.subject).sort();

it("marks mail that can wait by its label, or by the category of everybody in it", async () => {
  await db.query("insert into sender_categories (id, mail_account_id, name, color, position) values ('c_news', $1, 'Newsletters', 'grey', 0), ('c_team', $1, 'Team', 'blue', 1)", [ACCOUNT]);
  for (const [id, email, category] of [["s1", "news@paper.test", "c_news"], ["s2", "mo@team.test", "c_team"]]) {
    await db.query("insert into senders (id, mail_account_id, email, domain, first_seen_at, last_seen_at) values ($1, $2, $3, split_part($3, '@', 2), now(), now())", [id, ACCOUNT, email]);
    await db.query("insert into sender_category_assignments (sender_id, category_id, mail_account_id, source) values ($1, $2, $3, 'user')", [id, category, ACCOUNT]);
  }
  await put("by-sender", "News@Paper.test");
  await put("by-label", "x@shop.test", { labels: ["Marketing"] });
  await put("colleague", "mo@team.test");
  await put("unknown", "who@else.test");
  await put("forwarded", "news@paper.test", { threadId: "t_mixed" });
  await put("forwarded-on", "mo@team.test", { threadId: "t_mixed" });
  expect(await quiet()).toEqual(["by-label", "by-sender"]);
});

it("the sample mail has something to fold, a code and files that can be looked at", async () => {
  const account = (await getAccount(db, ACCOUNT))!;
  await fillSandboxWithSamples(db, account, { threads: 60, seed: 5 });
  expect((await quiet()).length).toBeGreaterThan(1);
  const threads = (await listMailThreads(db, account, { view: "inbox", limit: 100 })).threads;
  expect(threads.find((thread) => thread.subject.includes("Cloudnotes"))?.snippet).toContain("418 207");
  expect(threads.find((thread) => thread.subject.includes("market stall"))?.files).toBe(4);
});
