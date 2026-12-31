import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  cancelReportHistory, createSandboxStore, deleteAccountData, deleteReportFacts, discoverAccountTables, exportAccountData, getReportState, ingestMessageEvent, listReportPasses, measureInbox, recordMessages, REPORT_JOBS,
  requestReportHistory, requestReportUpdate, requestReprocess, resumeReportHistory, runOne, runReportPass, type Db, type MailAccount,
} from "@app/db";
import { readOnly, type MailProvider } from "@app/mail";
import { ACCOUNT, addRule, deliver, engineFor, fakePlanner, handlersFor, OWNER, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => void (db = await setupDb()));
beforeEach(() => reset(db));
afterAll(() => db.close());

const engine = (wrap?: (provider: MailProvider) => MailProvider) => engineFor(db, fakePlanner(), wrap);
const account = async () => (await db.query<MailAccount>("select * from mail_accounts where id = $1", [ACCOUNT]))[0]!;
const reader = async (wrap?: (provider: MailProvider) => MailProvider) => readOnly(engine(wrap).providerFor(await account()));
/** Run what is due, whatever its backoff, until nothing is left (jobs planned for later stay). */
async function drain(e = engine()) {
  for (let i = 0; i < 500; i++) if (!(await runOne(db, handlersFor(e), { backoffSeconds: 0 }))) return;
}
async function put(id: string, thread: string, at: string | Date, opts: { sent?: boolean; from?: string; to?: string[]; cc?: string[]; headers?: Record<string, string>; body?: string; archived?: boolean } = {}) {
  await createSandboxStore(db, ACCOUNT).insert({
    id, threadId: thread, kind: opts.sent ? "sent" : "inbound", fromName: opts.sent ? null : "Ann Lee", fromEmail: opts.sent ? OWNER : opts.from ?? "ann@acme.test", toEmail: opts.to?.[0] ?? (opts.sent ? "ann@acme.test" : OWNER),
    toEmails: opts.to, cc: opts.cc, subject: "Secret subject", body: opts.body ?? "Secret words", labels: [], archived: opts.archived ?? false, isRead: false, starred: false, authPass: true, createdAt: new Date(at), headers: opts.headers,
  });
}
const facts = () => db.query("select * from mail_facts order by at, message_id");
const waits = () => db.query("select side, person, opened_id, reply_id, extract(epoch from replied_at - opened_at)::int / 60 as minutes from mail_waits order by opened_at, side desc");
const push = (messageId: string, eventId: string) => ingestMessageEvent(db, { accountId: ACCOUNT, provider: "sandbox", eventId, messageId, payload: { messageId } });
const ago = (days: number) => new Date(Date.now() - days * 86_400_000);

describe("what is kept about a message", () => {
  it("times, addresses, sizes and flags, never the subject or the text", async () => {
    await put("m1", "t1", ago(3), { body: "Secret words", cc: ["Bob@Acme.test"] });
    await requestReportHistory(db, ACCOUNT, "all");
    await drain();
    const [row] = await facts();
    expect(row).toMatchObject({ message_id: "m1", thread_id: "t1", outbound: false, kind: "person", person: "ann@acme.test", person_name: "Ann Lee", domain: "acme.test", text_chars: 12, files: 0 });
    expect(JSON.stringify(await exportAccountData(db, ACCOUNT).then((all) => [all!.tables.mail_facts, all!.tables.mail_waits, all!.tables.report_passes]))).not.toMatch(/Secret/);
  });

  it("tells people, mailings, machines and notes to oneself apart", async () => {
    await put("person", "a", ago(9), { body: "Yes.\n> Click to unsubscribe" }); // the quoted footer is not theirs
    await put("list", "b", ago(8), { from: "news@shop.test", headers: { "List-Id": "x <x.shop.test>" } });
    await put("footer", "c", ago(7), { from: "hello@shop.test", body: "Offers!\nUnsubscribe here" });
    await put("away", "d", ago(6), { headers: { "Auto-Submitted": "auto-replied" } });
    await put("robot", "e", ago(5), { from: "no-reply@bank.test" });
    await put("cc", "f", ago(4), { to: ["bob@acme.test"], cc: [OWNER] });
    await put("self", "g", ago(3), { sent: true, to: [OWNER] });
    await put("vacation", "h", ago(2), { sent: true, headers: { "Auto-Submitted": "auto-replied" } });
    await put("mine", "i", ago(1), { sent: true, to: ["ann@acme.test", OWNER], cc: ["bob@acme.test"] });
    await requestReportHistory(db, ACCOUNT, "all");
    await drain();
    expect((await facts()).map((row) => `${row.message_id} ${row.kind}`)).toEqual(["person person", "list list", "footer list", "away automatic", "robot automatic", "cc person", "self self", "vacation automatic", "mine person"]);
    expect((await facts()).find((row) => row.message_id === "cc").cc_only).toBe(true);
    expect((await facts()).find((row) => row.message_id === "mine").recipients).toEqual(["ann@acme.test", "bob@acme.test"]);
    expect((await waits()).map((wait) => `${wait.side} ${wait.opened_id}`)).toEqual(["you person", "them mine"]);
  });

  it("reads a sign-off as one, once, and keeps only that it was one", async () => {
    await put("q", "t", ago(3), { body: "Can you send the plan?" });
    await put("a", "t", ago(2), { sent: true, body: "Here it is. Let me know if anything is missing." });
    await put("bye", "t", ago(1), { body: "Thanks, all sorted!" });
    await requestReportHistory(db, ACCOUNT, "all");
    await drain();
    expect((await facts()).map((row) => row.closing)).toEqual([false, false, true]);
    expect((await waits()).map((wait) => `${wait.side} ${wait.reply_id}`)).toEqual(["you a", "them bye"]);
  });

  it("a reply a rule sent on its own is not the user's answer; an approved one is", async () => {
    await requestReportHistory(db, ACCOUNT, "all");
    await drain();
    for (const [trust, asked] of [["auto_all", false], ["suggest", true]] as const) {
      const rule = await addRule(db, { name: `R${asked}`, conditions: { subject: asked ? "second" : "first" }, trustLevel: trust, actions: [{ type: "label", params: { label: "x" } }] });
      const id = await deliver(db, { from: "ann@acme.test", subject: asked ? "second" : "first", body: "Hi" });
      await drain();
      const [decision] = await db.query("select id from decisions where message_id = $1", [id]);
      const sentId = `sent_${asked}`;
      await put(sentId, `t_${id}`, new Date(Date.now() + 60_000), { sent: true });
      await db.query("insert into actions_log (id, decision_id, position, type, tier, params, status, policy_reason, asked, rule_id, result) values ($1, $2, 5, 'reply', 2, '{}', 'applied', 'x', $3, $4, $5)", [`a_${asked}`, decision.id, asked, rule, JSON.stringify({ messageId: sentId })]);
      await push(sentId, `e_${asked}`);
      await drain();
    }
    expect((await facts()).filter((row) => row.outbound).map((row) => `${row.message_id} ${row.kind}`)).toEqual(["sent_false automatic", "sent_true person"]);
    expect((await waits()).filter((wait) => wait.side === "you").map((wait) => wait.reply_id)).toEqual([null, "sent_true"]);
  });
});

describe("once per message", () => {
  it("under duplicate delivery, retries, reprocessing and a scan of the same mail", async () => {
    await requestReportHistory(db, ACCOUNT, "all");
    await drain();
    const id = await deliver(db, { from: "ann@acme.test", subject: "Hello", body: "Question" });
    await push(id, "again");
    await drain();
    await requestReprocess(db, { accountId: ACCOUNT, messageId: id, requestId: "r1" });
    await db.query("update jobs set status = 'queued', run_at = now() where type = 'process-message'");
    await drain();
    await requestReportUpdate(db, ACCOUNT);
    await drain();
    expect((await facts()).map((row) => row.message_id)).toEqual([id]);
    expect(await waits()).toHaveLength(1);
  });

  it("when several writers store parts of one conversation at the same moment", async () => {
    const acct = await account();
    for (let i = 0; i < 12; i++) await put(`c${i}`, "t", new Date(Date.UTC(2026, 2, 2, 9, i * 10)), { sent: i % 2 === 1 });
    const provider = engine().providerFor(acct);
    const all = (await provider.getThread("t")).messages;
    await Promise.all([...all.map((message) => recordMessages(db, acct, [message])), recordMessages(db, acct, all), recordMessages(db, acct, [...all].reverse())]);
    expect(await facts()).toHaveLength(12);
    const rows = await waits();
    expect(rows).toHaveLength(12);
    expect(rows.filter((row) => row.minutes === 10)).toHaveLength(11); // the last one is still open
  });

  it("nothing is recorded while reports are off", async () => {
    await deliver(db, { from: "ann@acme.test", subject: "Hello", body: "Question" });
    await drain();
    expect(await facts()).toEqual([]);
    expect(await db.query("select 1 from jobs where type like 'reports%'")).toEqual([]);
  });

  it("a reply to a conversation the app has not seen brings in the rest of it", async () => {
    await requestReportHistory(db, ACCOUNT, "3m");
    await drain();
    await put("old", "tq", ago(400));
    await put("sent", "tq", ago(399), { sent: true });
    await deliver(db, { id: "new", threadId: "tq", from: "ann@acme.test", subject: "Re: Hello", body: "Thanks" });
    await drain();
    expect((await facts()).map((row) => row.message_id)).toEqual(["old", "sent", "new"]);
  });
});

describe("reading the past", () => {
  /** Ten conversations, one a day: t0 is the newest. Each has a question and an answer 30 minutes later. */
  const fill = async (count = 10) => { for (let i = 0; i < count; i++) { await put(`q${i}`, `t${i}`, ago(i + 1)); await put(`a${i}`, `t${i}`, new Date(ago(i + 1).getTime() + 30 * 60_000), { sent: true }); } };

  it("stops half way without losing its place, says how far it got, and carries on", async () => {
    await fill();
    const request = await requestReportHistory(db, ACCOUNT, "all");
    if (!request.ok) throw new Error();
    const acct = await account();
    let pages = 0;
    const breaks = await reader((provider) => new Proxy(provider, { get: (target, key) => key === "listThreads" ? async (input: any) => { if (++pages > 3) throw new Error("connection reset"); return target.listThreads(input); } : (target as any)[key]?.bind?.(target) ?? (target as any)[key] }));
    await expect(runReportPass(db, breaks, acct, request.passId, { pageSize: 2 })).rejects.toThrow("connection reset");
    expect(await facts()).toHaveLength(12);
    const state = (await getReportState(db, ACCOUNT))!;
    expect(state.completeAll).toBe(false);
    expect(Math.round((Date.now() - state.completeSince!.getTime()) / 86_400_000)).toBe(6);

    expect(await runReportPass(db, await reader(), acct, request.passId, { pageSize: 2 })).toBe("done");
    expect(await facts()).toHaveLength(20);
    expect((await listReportPasses(db, ACCOUNT))[0]).toMatchObject({ status: "done", conversations: 10, added: 20 });
    expect((await getReportState(db, ACCOUNT))!.completeAll).toBe(true);
    expect((await waits()).filter((wait) => wait.side === "you").every((wait) => wait.minutes === 30)).toBe(true);
  });

  it("a page whose saving failed is read again and counted once", async () => {
    await fill(4);
    const request = await requestReportHistory(db, ACCOUNT, "all");
    if (!request.ok) throw new Error();
    const acct = await account();
    const broken: Db = { ...db, tx: async (fn) => db.tx(async (tx) => { await fn(tx); throw new Error("killed before commit"); }) };
    await expect(runReportPass(broken, await reader(), acct, request.passId, { pageSize: 2 })).rejects.toThrow("killed");
    expect(await facts()).toEqual([]);
    await runReportPass(db, await reader(), acct, request.passId, { pageSize: 2 });
    expect((await listReportPasses(db, ACCOUNT))[0]).toMatchObject({ conversations: 4, added: 8 });
  });

  it("goes back only as far as asked, and further later without reading twice", async () => {
    await put("recent", "r", ago(5));
    for (let i = 0; i < 3; i++) await put(`old${i}`, `o${i}`, ago(200 + i));
    const acct = await account();
    const first = await requestReportHistory(db, ACCOUNT, "3m");
    if (!first.ok) throw new Error();
    await runReportPass(db, await reader(), acct, first.passId, { pageSize: 1 });
    expect((await getReportState(db, ACCOUNT))!.completeAll).toBe(false);
    expect((await facts()).map((row) => row.message_id)).toEqual(["old0", "recent"]); // it reads one past the limit to know it is there
    const opened: string[] = [];
    const counting = await reader((provider) => new Proxy(provider, { get: (target, key) => key === "getThread" ? (id: string) => { opened.push(id); return target.getThread(id); } : (target as any)[key]?.bind?.(target) ?? (target as any)[key] }));
    const second = await requestReportHistory(db, ACCOUNT, "all");
    if (!second.ok) throw new Error();
    await runReportPass(db, counting, acct, second.passId);
    expect(opened).toEqual(["o1", "o2"]);
    expect((await getReportState(db, ACCOUNT))!.completeAll).toBe(true);
  });

  it("can be stopped and carried on; two cannot run at once", async () => {
    await fill(3);
    await requestReportHistory(db, ACCOUNT, "all");
    expect(await requestReportHistory(db, ACCOUNT, "all")).toMatchObject({ ok: false });
    await cancelReportHistory(db, ACCOUNT);
    await drain();
    expect((await listReportPasses(db, ACCOUNT)).find((pass) => pass.kind === "history")!.status).toBe("cancelled");
    expect(await facts()).toEqual([]);
    expect(await resumeReportHistory(db, ACCOUNT)).toBe(true);
    expect(await resumeReportHistory(db, ACCOUNT)).toBe(false);
    await drain();
    expect(await facts()).toHaveLength(6);
  });

  it("notes a conversation that will not open, tries it again, and never takes an outage for gaps", async () => {
    await fill(5);
    let bad = true;
    const e = engine((provider) => new Proxy(provider, { get: (target, key) => key === "getThread" ? async (id: string) => { if (bad && id === "t2") throw new Error("server error"); return target.getThread(id); } : (target as any)[key]?.bind?.(target) ?? (target as any)[key] }));
    await requestReportHistory(db, ACCOUNT, "all");
    await drain(e);
    expect((await getReportState(db, ACCOUNT))!.gaps).toBe(1);
    expect(await facts()).toHaveLength(8);
    bad = false;
    await db.query("update jobs set run_at = now() where type = $1 and status = 'queued'", [REPORT_JOBS.tick]);
    await drain(e);
    expect((await getReportState(db, ACCOUNT))!.gaps).toBe(0);
    expect(await facts()).toHaveLength(10);

    await deleteReportFacts(db, ACCOUNT);
    const down = engine((provider) => new Proxy(provider, { get: (target, key) => key === "getThread" ? async () => { throw new Error("503"); } : (target as any)[key]?.bind?.(target) ?? (target as any)[key] }));
    await requestReportHistory(db, ACCOUNT, "all");
    await drain(down);
    expect((await listReportPasses(db, ACCOUNT)).find((pass) => pass.kind === "history")).toMatchObject({ status: "failed", unreadable: 0 });
    expect((await getReportState(db, ACCOUNT))!).toMatchObject({ gaps: 0, completeSince: null });
  });
});

describe("keeping up", () => {
  it("finds mail sent from another program, and leaves one next check however often it runs", async () => {
    await put("q", "t", ago(1));
    await requestReportHistory(db, ACCOUNT, "all");
    await drain();
    await put("a", "t", new Date(ago(1).getTime() + 45 * 60_000), { sent: true }); // no push for it
    for (let i = 0; i < 3; i++) { await db.query("update jobs set run_at = now() where type = $1 and status = 'queued'", [REPORT_JOBS.tick]); await drain(); }
    expect((await waits())[0]).toMatchObject({ side: "you", reply_id: "a", minutes: 45 });
    expect((await db.query("select count(*)::int as n from jobs where type = $1 and status = 'queued'", [REPORT_JOBS.tick]))[0].n).toBeLessThanOrEqual(1);
    await deliver(db, { from: "ann@acme.test", subject: "Another", body: "x" }); // the message hook repairs a chain that broke
    await db.query("delete from jobs where type = $1", [REPORT_JOBS.tick]);
    await drain();
    expect((await db.query("select count(*)::int as n from jobs where type = $1 and status = 'queued'", [REPORT_JOBS.tick]))[0].n).toBe(1);
  });

  it("measures the inbox once a day in the account's time zone, and says when it stopped counting", async () => {
    for (let i = 0; i < 4; i++) await put(`m${i}`, `t${i}`, ago(i + 1), { archived: i === 3 });
    await db.query("insert into account_settings (mail_account_id, timezone) values ($1, 'Pacific/Auckland')", [ACCOUNT]);
    await requestReportHistory(db, ACCOUNT, "all");
    const acct = await account();
    expect(await measureInbox(db, await reader(), acct, new Date("2026-04-04T13:00:00Z"))).toBe(true); // 02:00 on the 5th
    expect(await measureInbox(db, await reader(), acct, new Date("2026-04-05T10:00:00Z"))).toBe(false);
    expect(await measureInbox(db, await reader(), acct, new Date("2026-04-05T13:00:00Z"))).toBe(true);
    expect(await db.query("select to_char(day, 'YYYY-MM-DD') as day, conversations, unread, capped from mail_inbox_days order by 1")).toEqual([
      { day: "2026-04-05", conversations: 3, unread: 3, capped: false }, { day: "2026-04-06", conversations: 3, unread: 3, capped: false }]);
  });

  it("does nothing while the mailbox is disconnected but keeps the next check", async () => {
    await requestReportHistory(db, ACCOUNT, "all");
    await drain();
    await db.query("update mail_accounts set status = 'disconnected' where id = $1", [ACCOUNT]);
    await db.query("update jobs set run_at = now() where type = $1 and status = 'queued'", [REPORT_JOBS.tick]);
    await db.query("update jobs set key = key || ':moved' where type = $1", [REPORT_JOBS.tick]);
    await drain();
    expect((await db.query("select count(*)::int as n from jobs where type = $1 and status = 'queued'", [REPORT_JOBS.tick]))[0].n).toBe(1);
  });
});

describe("turning reports off", () => {
  it("forgets everything, and a pass that is still running stores nothing more", async () => {
    for (let i = 0; i < 4; i++) await put(`m${i}`, `t${i}`, ago(i + 1));
    const request = await requestReportHistory(db, ACCOUNT, "all");
    if (!request.ok) throw new Error();
    const acct = await account();
    const cutOff = await reader((provider) => new Proxy(provider, { get: (target, key) => key === "getThread" ? async (id: string) => { await deleteReportFacts(db, ACCOUNT); return target.getThread(id); } : (target as any)[key]?.bind?.(target) ?? (target as any)[key] }));
    expect(await runReportPass(db, cutOff, acct, request.passId)).toBe("skipped");
    for (const table of ["report_state", "mail_facts", "mail_waits", "report_passes", "report_gaps", "mail_inbox_days"]) expect(await db.query(`select 1 from ${table}`)).toEqual([]);
    expect(await db.query("select 1 from jobs where type like 'reports%' and status = 'queued'")).toEqual([]);
  });

  it("export and “delete my data” reach every table", async () => {
    const tables = ["report_state", "mail_facts", "mail_waits", "report_passes", "report_gaps", "mail_inbox_days", "report_goals", "saved_reports", "report_sends"];
    expect((await discoverAccountTables(db)).map((entry) => entry.table)).toEqual(expect.arrayContaining(tables));
    await put("m", "t", ago(1));
    await requestReportHistory(db, ACCOUNT, "all");
    await drain();
    await deleteAccountData(db, ACCOUNT);
    for (const table of tables) expect(await db.query(`select 1 from ${table}`)).toEqual([]);
  });
});
