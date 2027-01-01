import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assignByUser, createCategory, getAccount, listCategoryThreads, listSenders, mailOverview, type Db, type MailAccount } from "@app/db";
import { ACCOUNT, deliver, reset, setupDb } from "./harness";
import { drain } from "./learning-helpers";

let db: Db;
let account: MailAccount;
beforeAll(async () => void (db = await setupDb()));
beforeEach(async () => { await reset(db); account = (await getAccount(db, ACCOUNT))!; });
afterAll(() => db.close());

const noModel = { classify: async () => ({ ruleId: null, confidence: 1, reason: "none" }) } as any;
const subjects = (page: { threads: { subject: string }[] } | null) => page!.threads.map((thread) => thread.subject).sort();
async function category(name: string, emails: string[]) {
  const made = await createCategory(db, ACCOUNT, { name } as never);
  const ids = (await listSenders(db, ACCOUNT)).filter((sender) => emails.includes(sender.email)).map((sender) => sender.id);
  expect(ids).toHaveLength(emails.length);
  if (ids.length > 0) await assignByUser(db, ACCOUNT, ids, made.id);
  return made.id;
}

describe("mail by category of sender", () => {
  it("lists only its own senders, and counts their unread conversations", async () => {
    for (const [from, subject] of [["ann@x.test", "Quote"], ["ann@x.test", "Order"], ["joann@x.test", "Not hers"], ["news@shop.test", "Sale"]]) await deliver(db, { from: from!, subject: subject!, body: "plain words" });
    await drain(db, noModel);
    const clients = await category("Clients", ["ann@x.test"]);
    const empty = await category("Nobody yet", []);
    expect(subjects(await listCategoryThreads(db, account, clients, { view: "all" }))).toEqual(["Order", "Quote"]);
    expect(subjects(await listCategoryThreads(db, account, clients, { view: "all", query: "quote" }))).toEqual(["Quote"]);
    expect(subjects(await listCategoryThreads(db, account, empty, { view: "all" }))).toEqual([]);
    expect(await listCategoryThreads(db, account, "cat_none", { view: "all" })).toBeNull();
    expect(await listCategoryThreads(db, { ...account, id: "acct_other" }, clients, { view: "all" })).toBeNull();

    await db.query("update sandbox_messages set is_read = true where mail_account_id = $1 and subject = 'Quote'", [ACCOUNT]);
    expect((await mailOverview(db, account)).categories).toEqual([{ id: clients, name: "Clients", color: "grey", unread: 1 }]);
    expect(subjects(await listCategoryThreads(db, account, clients, { view: "all", unreadOnly: true }))).toEqual(["Order"]);
  });

  it("finds everything in a large category, page by page", async () => {
    const people = Array.from({ length: 45 }, (_, index) => `p${index}@many.test`);
    for (const from of [...people, "else@x.test"]) await deliver(db, { from, subject: from, body: "x" });
    await drain(db, noModel);
    const id = await category("Many", people);
    const found: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const answer = await listCategoryThreads(db, account, id, { view: "all", limit: 10, cursor });
      found.push(...subjects(answer));
      if (!answer!.nextCursor) break;
      cursor = answer!.nextCursor;
    }
    expect(found.sort()).toEqual([...people].sort());
  });
});
