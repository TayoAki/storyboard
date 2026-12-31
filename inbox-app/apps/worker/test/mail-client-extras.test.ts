import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  attachToSandboxMessage, createSandboxStore, deleteAccountData, discoverAccountTables, getAccount, getTranslation, identityFrom, listMailTabs, listSignatures, listTabThreads, mailDetailsFor, orderMailTabs, OTHER_TAB, removeTranslation, requestTranslation,
  saveIdentity, saveMailSearch, saveMailTab, saveSignature, searchMail, setSandboxHtml, tokensUsedToday, updateAccountSettings, type Db, type MailAccount,
} from "@app/db";
import { setTranslator } from "../src/features/mail-translate";
import { ACCOUNT, actionsFor, addRule, deliver, reset, sent, setupDb } from "./harness";
import { drain } from "./learning-helpers";

let db: Db;
let account: MailAccount;
beforeAll(async () => void (db = await setupDb()));
beforeEach(async () => { await reset(db); account = (await getAccount(db, ACCOUNT))!; });
afterAll(async () => { setTranslator(null); await db.close(); });
const noModel = { classify: async () => ({ ruleId: null, confidence: 1, reason: "none" }) } as any;
const subjects = (page: { threads: { subject: string }[] } | null) => page!.threads.map((thread) => thread.subject).sort();

it("a rule's forward keeps the attachments, with an AI-filled or written note too", async () => {
  await addRule(db, { name: "Books", conditions: { subject: "invoice" }, trustLevel: "auto_all", actions: [{ type: "forward", params: { to: "books@mycompany.com", note: "Please file" } }] });
  const id = await deliver(db, { from: "ann@acme.test", subject: "Invoice 7", body: "Attached." });
  await attachToSandboxMessage(db, ACCOUNT, id, [{ id: "a", name: "invoice.pdf", type: "application/pdf", content: Buffer.from("the invoice") }]);
  await drain(db, noModel);
  expect(await actionsFor(db, id)).toMatchObject([{ type: "forward", status: "applied" }]);
  const [out] = await sent(db);
  expect(out.body).toMatch(/^Please file\n\n-+ Forwarded message/);
  const file = await mailDetailsFor(db, account).readAttachment(out.id, "a", 1000);
  expect([file.name, file.content.toString()]).toEqual(["invoice.pdf", "the invoice"]);
});

describe("tabs and searches", () => {
  beforeEach(async () => {
    for (const [from, subject, days] of [["ann@acme.test", "Quote", 0], ["news@shop.test", "Sale", 0], ["bob@other.test", "Lunch", 3]] as const) {
      const id = await deliver(db, { from, subject, body: "x" });
      await db.query("update sandbox_messages set created_at = now() - make_interval(days => $2) where id = $1", [id, days]);
    }
  });
  it("a tab shows what matches, and Other the rest", async () => {
    const save = async (name: string, search: object) => { const result = await saveMailTab(db, ACCOUNT, { name, search }); return result!.ok ? (result as { id: string }).id : Promise.reject(new Error(JSON.stringify(result))); };
    const work = await save("Work", { from: ["acme.test"] });
    const shops = await save("Shops", { from: ["shop.test"], q: "dropped", view: "sent" });
    expect((await listMailTabs(db, ACCOUNT)).map((tab) => [tab.name, tab.search])).toEqual([["Work", { from: ["acme.test"] }], ["Shops", { from: ["shop.test"] }]]);
    expect(subjects(await listTabThreads(db, account, work, {}))).toEqual(["Quote"]);
    expect(subjects(await listTabThreads(db, account, OTHER_TAB, {}))).toEqual(["Lunch"]);
    expect(await listTabThreads(db, account, "tab_none", {})).toBeNull();
    expect(await orderMailTabs(db, ACCOUNT, [shops, work])).toBe(true);
    expect((await listMailTabs(db, ACCOUNT)).map((tab) => tab.name)).toEqual(["Shops", "Work"]);
    expect(await orderMailTabs(db, ACCOUNT, [shops])).toBe(false);
    expect(await saveMailTab(db, ACCOUNT, { name: "work", search: { from: ["x"] } })).toMatchObject({ ok: false });
    expect(await saveMailTab(db, ACCOUNT, { name: "Empty", search: { q: "only words" } })).toMatchObject({ ok: false });
    expect(await saveMailTab(db, "acct_x", { id: work, name: "Mine", search: { from: ["x"] } })).toBeNull();
  });
  it("searches by day in the account's time zone, and by size", async () => {
    await updateAccountSettings(db, ACCOUNT, { timezone: "Pacific/Auckland" });
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Pacific/Auckland" });
    expect(subjects(await searchMail(db, account, { after: today }))).toEqual(["Quote", "Sale"]);
    expect(subjects(await searchMail(db, account, { q: "x", from: ["other"] }))).toEqual(["Lunch"]);
    expect(subjects(await searchMail(db, account, { minMb: 0.1 }))).toEqual([]);
    expect(await saveMailSearch(db, ACCOUNT, { name: "Nothing", search: { view: "sent" } })).toMatchObject({ ok: false });
  });
});

describe("signatures and identities", () => {
  it("only one signature is the default for each use, and an identity needs an address the mailbox may use", async () => {
    const save = (name: string, forNew: boolean, forReplies: boolean) => saveSignature(db, ACCOUNT, { name, body: `-- ${name}`, forNew, forReplies }) as Promise<{ ok: true; id: string }>;
    const a = await save("A", true, true);
    const b = await save("B", true, false);
    expect((await listSignatures(db, ACCOUNT)).map((entry) => [entry.name, entry.forNew, entry.forReplies])).toEqual([["A", false, true], ["B", true, false]]);
    await saveSignature(db, ACCOUNT, { id: a.id, name: "A", body: "x", forNew: false, forReplies: false });
    expect((await listSignatures(db, ACCOUNT)).map((entry) => [entry.forNew, entry.forReplies])).toEqual([[false, false], [true, false]]);
    const allowed = [{ email: "me@mycompany.com", primary: true }];
    expect(await saveIdentity(db, ACCOUNT, { email: "boss@bank.test", name: "", isDefault: false }, allowed)).toMatchObject({ ok: false });
    const made = (await saveIdentity(db, ACCOUNT, { email: "Me@mycompany.com", name: "Sam\r\nBcc: x@evil.test <x>", signatureId: b.id, isDefault: true }, allowed)) as { ok: true; id: string };
    expect(await identityFrom(db, ACCOUNT, made.id)).toEqual({ email: "me@mycompany.com", name: "Sam Bcc x evil.test x" });
    expect(await identityFrom(db, "acct_x", made.id)).toBeNull();
  });
});

describe("translation", () => {
  const ask = (messageId: string) => requestTranslation(db, { accountId: ACCOUNT, messageId, subject: "Hola", language: "English" });
  it("is made once by the worker, counts towards the AI budget, and stops when that is used", async () => {
    let calls = 0;
    setTranslator(async (input) => (calls++, { detected: "Spanish", text: `[${input.language}] ${input.text}`, usage: { model: "m", tokensIn: 700, tokensOut: 500 } }));
    const id = await deliver(db, { from: "ana@acme.test", subject: "Hola", body: "¿Qué tal?" });
    await db.query("delete from jobs");
    const asked = (await ask(id))!;
    await drain(db);
    expect(await getTranslation(db, ACCOUNT, asked.id)).toMatchObject({ status: "done", detected: "Spanish", text: "[English] ¿Qué tal?", cut: false });
    await ask(id);
    await drain(db);
    expect(calls).toBe(1);
    expect(await tokensUsedToday(db, ACCOUNT)).toBe(1200);
    expect(await getTranslation(db, "acct_x", asked.id)).toBeNull();

    // Throwing the text away does not give the tokens back.
    expect(await removeTranslation(db, ACCOUNT, asked.id)).toBe(true);
    expect(await tokensUsedToday(db, ACCOUNT)).toBe(1200);
    await updateAccountSettings(db, ACCOUNT, { dailyTokenBudget: 1000 });
    await ask(id);
    await drain(db);
    expect(await getTranslation(db, ACCOUNT, asked.id)).toMatchObject({ status: "failed", error: expect.stringContaining("budget") });
    expect(calls).toBe(1);
  });
});

it("the export and 'delete my data' cover every new table", async () => {
  const covered = (await discoverAccountTables(db)).map((entry) => entry.table);
  // mail_preferences is the person's, not the mailbox's: it goes with the person.
  expect(covered).not.toContain("mail_preferences");
  const mine = ["mail_picture_senders", "mail_tabs", "mail_searches", "mail_snoozes", "mail_signatures", "mail_signature_defaults", "mail_identities", "mail_absences", "mail_absence_replies", "mail_absence_skips", "mail_translations", "sandbox_html"];
  expect(covered).toEqual(expect.arrayContaining(mine));
  const id = "h1";
  await createSandboxStore(db, ACCOUNT).insert({ id, threadId: "t", kind: "inbound", fromName: null, fromEmail: "a@b.test", toEmail: "me@mycompany.com", subject: "x", body: "x", labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date() });
  await setSandboxHtml(db, ACCOUNT, id, "<b>x</b>");
  await saveMailTab(db, ACCOUNT, { name: "A", search: { from: ["x"] } });
  await deleteAccountData(db, ACCOUNT);
  for (const table of mine) expect((await db.query(`select count(*)::int as n from ${table}`))[0].n, table).toBe(0);
});
