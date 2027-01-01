import dns from "node:dns";
import { readdirSync, readFileSync, statSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applySenderAction, BLOCK_RULE_NAME, blockRuleId, createArchiveBatch, createSandboxStore, getBlockRuleState, getSenderDetail,
  ingestMessageEvent, listArchiveBatches, listRules, listSenders, MAX_BLOCKED_SENDERS, recordSenderMessage, requestArchiveUndo,
  requestUndo, runUntilEmpty, SenderLimitError, syncBlockRule, type Db,
} from "@app/db";
import type { MailProvider } from "@app/mail";
import { ACCOUNT, actionsFor, addRule, decisionFor, deliver, engineFor, fakePlanner, handlersFor, mailbox, OWNER, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const drain = (wrap?: (p: MailProvider) => MailProvider) => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner(), wrap)), { backoffSeconds: 0 });
const sender = async (email: string) => (await listSenders(db, ACCOUNT)).find((s) => s.email === email)!;
const NEWS = "news@brand.test";
const UNSUB = "https://mail.brand.test/u/abc123";

describe("sender statistics", () => {
  it("counts each email once and records how it was handled", async () => {
    await addRule(db, { name: "Promos", conditions: { subject: "sale" }, actions: [{ type: "archive" }] });
    await addRule(db, { name: "Ask first", conditions: { subject: "invoice" }, trustLevel: "suggest", actions: [{ type: "label", params: { label: "Bills" } }] });
    const first = await deliver(db, { from: "News@Brand.test", subject: "Spring sale", body: `Deals inside.\n\nUnsubscribe: ${UNSUB}` });
    await deliver(db, { from: NEWS, subject: "Summer sale", body: "More deals." });
    await deliver(db, { from: NEWS, subject: "Your invoice", body: "Attached." });
    await deliver(db, { from: NEWS, subject: "Hello", body: "No rule for this one." });
    await deliver(db, { from: "friend@x.test", subject: "Lunch?", body: "Noon? http://x.test/unsubscribe" });
    await drain();

    expect(await listSenders(db, ACCOUNT)).toHaveLength(2);
    expect(await sender(NEWS)).toMatchObject({
      email: NEWS, domain: "brand.test", total: 4, recent: 4, matched: 3, archived: 2, neededApproval: 1,
      unsubscribeUrl: UNSUB, unsubscribeHost: "mail.brand.test", status: "new", blocked: false,
    });
    // An http link is never stored.
    expect(await sender("friend@x.test")).toMatchObject({ total: 1, matched: 0, unsubscribeUrl: null });

    // The same push again, and the hook's own write repeated, change nothing.
    await ingestMessageEvent(db, { accountId: ACCOUNT, provider: "sandbox", eventId: "evt_again", messageId: first, payload: {} });
    await db.query("update jobs set status = 'queued', run_at = now()");
    await drain();
    const again = await recordSenderMessage(db, {
      accountId: ACCOUNT, messageId: first, from: { email: NEWS }, receivedAt: new Date(), unsubscribeUrl: null, matched: true, archived: true, neededApproval: false,
    });
    expect(again.counted).toBe(false);
    expect(await sender(NEWS)).toMatchObject({ total: 4, archived: 2 });
  });

  it("prefers the List-Unsubscribe header over the body, with the same safety checks", async () => {
    const header = "https://mail.brand.test/list/unsubscribe?u=9";
    // Header and body both have a link: the header wins.
    await deliver(db, { from: NEWS, subject: "One", body: `Deals.\n\nUnsubscribe: ${UNSUB}`, headers: { "List-Unsubscribe": `<mailto:leave@brand.test>, <${header}>` } });
    await drain();
    expect(await sender(NEWS)).toMatchObject({ unsubscribeUrl: header, unsubscribeHost: "mail.brand.test" });

    // A header with only a mailto address is not a link: the body is used.
    await deliver(db, { from: "only-mailto@list.test", subject: "Two", body: `Unsubscribe: ${UNSUB}`, headers: { "List-Unsubscribe": "<mailto:leave@list.test>" } });
    // An http or otherwise unsafe header link is ignored, never repaired, and the body is used instead.
    await deliver(db, { from: "plain-http@list.test", subject: "Three", body: `Unsubscribe: ${UNSUB}`, headers: { "List-Unsubscribe": "<http://list.test/u>" } });
    await deliver(db, { from: "ip@list.test", subject: "Four", body: "No link in the body.", headers: { "List-Unsubscribe": "<https://10.0.0.8/u>" } });
    await deliver(db, { from: "creds@list.test", subject: "Five", body: "No link in the body.", headers: { "List-Unsubscribe": "<https://user:pw@list.test/u>" } });
    // A header link with no unsubscribe wording anywhere still counts: the header itself says what it is.
    await deliver(db, { from: "header-only@list.test", subject: "Six", body: "Nothing here.", headers: { "List-Unsubscribe": "<https://list.test/x/42>" } });
    await drain();
    expect((await sender("only-mailto@list.test")).unsubscribeUrl).toBe(UNSUB);
    expect((await sender("plain-http@list.test")).unsubscribeUrl).toBe(UNSUB);
    expect((await sender("ip@list.test")).unsubscribeUrl).toBeNull();
    expect((await sender("creds@list.test")).unsubscribeUrl).toBeNull();
    expect((await sender("header-only@list.test")).unsubscribeUrl).toBe("https://list.test/x/42");
    // Nothing was stored that is not https.
    expect(await db.query("select 1 from senders where unsubscribe_url is not null and unsubscribe_url not like 'https://%'")).toEqual([]);
  });

  it("does not count mail the owner sent, and refuses to store an unsafe link", async () => {
    await createSandboxStore(db, ACCOUNT).insert({
      id: "sbx_out", threadId: "t_out", kind: "sent", fromName: null, fromEmail: OWNER, toEmail: "client@x.test", subject: "Re: hi", body: "Unsubscribe: https://x.test/unsubscribe",
      labels: [], archived: false, isRead: true, starred: false, authPass: true, createdAt: new Date(),
    });
    await ingestMessageEvent(db, { accountId: ACCOUNT, provider: "sandbox", eventId: "evt_out", messageId: "sbx_out", payload: {} });
    await drain();
    expect(await listSenders(db, ACCOUNT)).toHaveLength(0);

    await recordSenderMessage(db, {
      accountId: ACCOUNT, messageId: "m1", from: { name: "Bad", email: "bad@x.test" }, receivedAt: new Date(), unsubscribeUrl: "https://10.0.0.1/unsubscribe", matched: false, archived: false, neededApproval: false,
    });
    expect(await sender("bad@x.test")).toMatchObject({ name: "Bad", unsubscribeUrl: null });
  });

  it("shows recent emails, matching rules and weekly volume for one sender", async () => {
    await addRule(db, { name: "Promos", conditions: { subject: "sale" }, actions: [{ type: "archive" }] });
    await deliver(db, { from: NEWS, subject: "Spring sale", body: "x" });
    await deliver(db, { from: NEWS, subject: "Hello", body: "x" });
    await drain();
    const detail = (await getSenderDetail(db, ACCOUNT, (await sender(NEWS)).id))!;
    expect(detail.emails.map((e) => e.subject).sort()).toEqual(["Hello", "Spring sale"]);
    expect(detail.rules).toEqual([{ name: "Promos", count: 1 }]);
    expect(detail.weeks).toHaveLength(12);
    expect(detail.weeks.reduce((sum, week) => sum + week.count, 0)).toBe(2);
    expect(await getSenderDetail(db, "acct_other", detail.sender.id)).toBeNull();
  });

  it("suggests a busy, mostly archived sender until the user keeps it", async () => {
    await addRule(db, { name: "Promos", conditions: { subject: "sale" }, actions: [{ type: "archive" }] });
    for (let n = 0; n < 4; n++) await deliver(db, { from: NEWS, subject: `Sale ${n}`, body: `Unsubscribe: ${UNSUB}` });
    await drain();
    const before = await sender(NEWS);
    expect(before.suggestion?.reasons).toEqual(["4 emails in the last 30 days", "All 4 were archived", "No rule has kept one in your inbox", "Has an unsubscribe link"]);
    await applySenderAction(db, ACCOUNT, [before.id], "keep");
    expect(await sender(NEWS)).toMatchObject({ status: "kept", suggestion: null });
  });
});

describe("stop seeing a sender", () => {
  it("keeps one rule in step with the list, and that rule archives the next email through the pipeline", async () => {
    await addRule(db, { name: "Star everything", conditions: { from: "@brand.test, @other.test" }, actions: [{ type: "star" }] });
    const old = await deliver(db, { from: NEWS, subject: "Before", body: "x" });
    await deliver(db, { from: "promo@other.test", subject: "Before", body: "x" });
    await drain();
    expect(await mailbox(db, old)).toMatchObject({ archived: false, starred: true });
    const news = await sender(NEWS);
    const promo = await sender("promo@other.test");

    // Created, above every other rule.
    expect(await applySenderAction(db, ACCOUNT, [news.id], "block")).toMatchObject({ changed: 1, skipped: [] });
    let rules = await listRules(db, ACCOUNT);
    expect(rules[0]).toMatchObject({
      id: blockRuleId(ACCOUNT), name: BLOCK_RULE_NAME, enabled: true, conditions: { from: NEWS }, trustLevel: "auto_reversible",
      actions: [{ type: "label", params: { label: "Unsubscribed" } }, { type: "archive" }],
    });
    expect(await sender(NEWS)).toMatchObject({ blocked: true });

    // The next email is archived and labelled by the rule engine, logged, and undoable.
    const next = await deliver(db, { from: NEWS, subject: "After", body: "x" });
    const other = await deliver(db, { from: "promo@other.test", subject: "After", body: "x" });
    await drain();
    expect(await mailbox(db, next)).toMatchObject({ archived: true, labels: ["Unsubscribed"], starred: false });
    expect(await decisionFor(db, next)).toMatchObject({ status: "applied", source: "static", rule_name: BLOCK_RULE_NAME });
    expect(await mailbox(db, other)).toMatchObject({ archived: false, starred: true });
    for (const action of await actionsFor(db, next)) expect(await requestUndo(db, action.id)).toBe(true);
    await drain();
    expect(await mailbox(db, next)).toMatchObject({ archived: false, labels: [] });

    // Updated: a second sender is added to the same rule, and blocking twice does not duplicate.
    await applySenderAction(db, ACCOUNT, [promo.id, news.id], "block");
    rules = await listRules(db, ACCOUNT);
    expect(rules.filter((rule) => rule.id === blockRuleId(ACCOUNT))).toHaveLength(1);
    expect(rules[0]!.conditions.from).toBe(`${NEWS}, promo@other.test`);
    expect(await getBlockRuleState(db, ACCOUNT)).toMatchObject({ exists: true, enabled: true, blocked: 2, inRule: 2 });

    // Unblocking one removes just that sender.
    await applySenderAction(db, ACCOUNT, [news.id], "unblock");
    expect((await listRules(db, ACCOUNT))[0]!.conditions.from).toBe("promo@other.test");
    const free = await deliver(db, { from: NEWS, subject: "Welcome back", body: "x" });
    await drain();
    expect(await mailbox(db, free)).toMatchObject({ archived: false, starred: true });

    // Removed with the last sender ("keep" unblocks too).
    await applySenderAction(db, ACCOUNT, [promo.id], "keep");
    expect((await listRules(db, ACCOUNT)).map((rule) => rule.name)).toEqual(["Star everything"]);
    expect(await sender("promo@other.test")).toMatchObject({ blocked: false, status: "kept" });
  });

  it("restores the rule when it was turned off or deleted from the rules screen", async () => {
    await deliver(db, { from: NEWS, subject: "Hi", body: "x" });
    await drain();
    await applySenderAction(db, ACCOUNT, [(await sender(NEWS)).id], "block");
    await db.query("update rules set enabled = false where id = $1", [blockRuleId(ACCOUNT)]);
    expect(await getBlockRuleState(db, ACCOUNT)).toMatchObject({ exists: true, enabled: false, blocked: 1 });
    await syncBlockRule(db, ACCOUNT);
    expect(await getBlockRuleState(db, ACCOUNT)).toMatchObject({ enabled: true });
    await db.query("delete from rules where id = $1", [blockRuleId(ACCOUNT)]);
    expect(await getBlockRuleState(db, ACCOUNT)).toMatchObject({ exists: false, blocked: 1, inRule: 0 });
    await syncBlockRule(db, ACCOUNT);
    expect(await getBlockRuleState(db, ACCOUNT)).toMatchObject({ exists: true, enabled: true, inRule: 1 });
  });

  it("picks another name when the user already has a rule with that name, and ignores other accounts' senders", async () => {
    await addRule(db, { name: BLOCK_RULE_NAME, conditions: { subject: "zzz" }, actions: [{ type: "star" }] });
    await deliver(db, { from: NEWS, subject: "Hi", body: "x" });
    await drain();
    await applySenderAction(db, ACCOUNT, [(await sender(NEWS)).id], "block");
    expect((await getBlockRuleState(db, ACCOUNT)).name).toBe(`${BLOCK_RULE_NAME} (2)`);
    expect(await applySenderAction(db, "acct_other", [(await sender(NEWS)).id], "unblock")).toMatchObject({ changed: 0 });
    expect(await sender(NEWS)).toMatchObject({ blocked: true });
  });

  it("refuses addresses that would break the rule's list, and stops at the limit", async () => {
    await recordSenderMessage(db, { accountId: ACCOUNT, messageId: "m_odd", from: { email: "a,b@odd.test" }, receivedAt: new Date(), unsubscribeUrl: null, matched: false, archived: false, neededApproval: false });
    const odd = await sender("a,b@odd.test");
    expect(await applySenderAction(db, ACCOUNT, [odd.id], "block")).toMatchObject({ changed: 0, skipped: [{ email: "a,b@odd.test" }] });
    expect(await getBlockRuleState(db, ACCOUNT)).toMatchObject({ exists: false, blocked: 0 });

    await db.query(
      `insert into senders (id, mail_account_id, email, domain, first_seen_at, last_seen_at, blocked, blocked_at)
       select 'snd_bulk_' || n, $1, 'bulk' || n || '@many.test', 'many.test', now(), now(), true, now() from generate_series(1, $2::int) n`,
      [ACCOUNT, MAX_BLOCKED_SENDERS],
    );
    await deliver(db, { from: NEWS, subject: "Hi", body: "x" });
    await drain();
    await expect(applySenderAction(db, ACCOUNT, [(await sender(NEWS)).id], "block")).rejects.toBeInstanceOf(SenderLimitError);
    expect(await sender(NEWS)).toMatchObject({ blocked: false });
    // Unblocking makes room again; the full list still fits in the rule.
    await applySenderAction(db, ACCOUNT, ["snd_bulk_1"], "unblock");
    await applySenderAction(db, ACCOUNT, [(await sender(NEWS)).id], "block");
    expect(await getBlockRuleState(db, ACCOUNT)).toMatchObject({ blocked: MAX_BLOCKED_SENDERS, inRule: MAX_BLOCKED_SENDERS });
  });
});

describe("archive existing mail", () => {
  it("archives what the app knows about for the sender, then undoes the whole batch", async () => {
    const ids = [
      await deliver(db, { from: NEWS, subject: "One", body: "x" }),
      await deliver(db, { from: NEWS, subject: "Two", body: "x" }),
      await deliver(db, { from: NEWS, subject: "Three", body: "x" }),
    ];
    const friend = await deliver(db, { from: "friend@x.test", subject: "Lunch?", body: "x" });
    await drain();
    // The user archived one by hand before the batch: it must stay archived after the undo.
    await createSandboxStore(db, ACCOUNT).update(ids[2]!, { archived: true });

    const batch = (await createArchiveBatch(db, ACCOUNT, [(await sender(NEWS)).id]))!;
    expect(batch.total).toBe(3);
    expect((await listArchiveBatches(db, ACCOUNT))[0]).toMatchObject({ label: NEWS, status: "queued", total: 3, processed: 0 });
    await drain();

    for (const id of ids) expect(await mailbox(db, id)).toMatchObject({ archived: true });
    expect(await mailbox(db, friend)).toMatchObject({ archived: false });
    expect((await listArchiveBatches(db, ACCOUNT))[0]).toMatchObject({ status: "done", processed: 3, archived: 2, unchanged: 1, failed: 0 });
    const items = await db.query("select status, inverse from sender_archive_items where batch_id = $1 and status = 'archived'", [batch.id]);
    expect(items.map((item) => item.inverse.op)).toEqual(["unarchive", "unarchive"]);

    expect(await requestArchiveUndo(db, "acct_other", batch.id)).toBe(false);
    expect(await requestArchiveUndo(db, ACCOUNT, batch.id)).toBe(true);
    expect(await requestArchiveUndo(db, ACCOUNT, batch.id)).toBe(false); // already under way
    await drain();
    expect(await mailbox(db, ids[0]!)).toMatchObject({ archived: false });
    expect(await mailbox(db, ids[1]!)).toMatchObject({ archived: false });
    expect(await mailbox(db, ids[2]!)).toMatchObject({ archived: true });
    expect((await listArchiveBatches(db, ACCOUNT))[0]).toMatchObject({ status: "undone", restored: 2, unchanged: 1 });
    expect(await requestArchiveUndo(db, ACCOUNT, batch.id)).toBe(false);
  });

  it("covers several senders in one batch and returns nothing when there is no mail", async () => {
    const a = await deliver(db, { from: NEWS, subject: "One", body: "x" });
    const b = await deliver(db, { from: "promo@other.test", subject: "Two", body: "x" });
    await drain();
    expect(await createArchiveBatch(db, ACCOUNT, ["snd_missing"])).toBeNull();
    expect(await createArchiveBatch(db, "acct_other", [(await sender(NEWS)).id])).toBeNull();
    await createArchiveBatch(db, ACCOUNT, [(await sender(NEWS)).id, (await sender("promo@other.test")).id]);
    await drain();
    expect((await listArchiveBatches(db, ACCOUNT))[0]).toMatchObject({ label: "2 senders", status: "done", archived: 2 });
    expect(await mailbox(db, a)).toMatchObject({ archived: true });
    expect(await mailbox(db, b)).toMatchObject({ archived: true });
  });

  it("refuses an email the app has no decision for, even if it is put in a batch", async () => {
    const known = await deliver(db, { from: NEWS, subject: "One", body: "x" });
    await drain();
    await createSandboxStore(db, ACCOUNT).insert({
      id: "sbx_private", threadId: "t", kind: "inbound", fromName: null, fromEmail: "bank@x.test", toEmail: OWNER, subject: "Statement", body: "x",
      labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date(),
    });
    const batch = (await createArchiveBatch(db, ACCOUNT, [(await sender(NEWS)).id]))!;
    await db.query("insert into sender_archive_items (batch_id, message_id) values ($1, 'sbx_private')", [batch.id]);
    await drain();
    expect(await mailbox(db, "sbx_private")).toMatchObject({ archived: false });
    expect(await mailbox(db, known)).toMatchObject({ archived: true });
    expect(await db.query("select status, error from sender_archive_items where message_id = 'sbx_private'")).toEqual([{ status: "failed", error: "Not an email this app has handled" }]);
    expect((await listArchiveBatches(db, ACCOUNT))[0]).toMatchObject({ status: "done", archived: 1, failed: 1 });
  });

  it("retries after a provider failure without losing the way back", async () => {
    const ids = [await deliver(db, { from: NEWS, subject: "One", body: "x" }), await deliver(db, { from: NEWS, subject: "Two", body: "x" })];
    await drain();
    const batch = (await createArchiveBatch(db, ACCOUNT, [(await sender(NEWS)).id]))!;
    let failures = 1;
    const flaky = (provider: MailProvider): MailProvider =>
      new Proxy(provider, {
        get: (target, prop) =>
          prop === "archive"
            ? async (...args: any[]) => {
                if (failures-- > 0) throw new Error("provider 503");
                return (target as any).archive(...args);
              }
            : (target as any)[prop].bind(target),
      });
    await drain(flaky);
    expect((await db.query("select attempts, status from jobs where key = $1", [`senders-archive:${batch.id}`]))[0]).toMatchObject({ attempts: 2, status: "done" });
    expect((await listArchiveBatches(db, ACCOUNT))[0]).toMatchObject({ status: "done", archived: 2, failed: 0 });
    await requestArchiveUndo(db, ACCOUNT, batch.id);
    await drain();
    for (const id of ids) expect(await mailbox(db, id)).toMatchObject({ archived: false });
  });
});

describe("nothing is asked of a sender until a person presses Unsubscribe", () => {
  it("makes no outbound connection while handling, listing and acting on a sender with a link", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const lookupSpy = vi.spyOn(dns, "lookup");
    const connectSpy = vi.spyOn(net.Socket.prototype, "connect");
    try {
      const id = await deliver(db, { from: NEWS, subject: "Sale", body: `Unsubscribe: ${UNSUB}` });
      await drain();
      const news = await sender(NEWS);
      expect(news.unsubscribeUrl).toBe(UNSUB);
      await getSenderDetail(db, ACCOUNT, news.id);
      await applySenderAction(db, ACCOUNT, [news.id], "unsubscribe");
      await applySenderAction(db, ACCOUNT, [news.id], "block");
      await createArchiveBatch(db, ACCOUNT, [news.id]);
      await deliver(db, { from: NEWS, subject: "Sale again", body: `Unsubscribe: ${UNSUB}` });
      await drain();
      expect(await mailbox(db, id)).toMatchObject({ archived: true });
      expect(await sender(NEWS)).toMatchObject({ status: "unsubscribed", blocked: true });

      expect(fetchSpy).not.toHaveBeenCalled();
      // Every socket opened goes to the database, and nothing looked up the link's host.
      const dbUrl = new URL(process.env.TEST_DATABASE_URL ?? "postgres://inbox:inbox@localhost:5432/inbox_test");
      // Check the spy itself: a socket opened on purpose is seen.
      const seen = connectSpy.mock.calls.length;
      const probe = new net.Socket();
      probe.on("error", () => {});
      probe.connect(Number(dbUrl.port || 5432), dbUrl.hostname);
      probe.destroy();
      expect(connectSpy.mock.calls.length).toBe(seen + 1);
      for (const call of connectSpy.mock.calls) {
        const target = typeof call[0] === "object" ? (call[0] as any) : { port: call[0], host: call[1] };
        expect(String(target.port)).toBe(dbUrl.port || "5432");
        expect(target.host).toBe(dbUrl.hostname);
      }
      for (const call of lookupSpy.mock.calls) expect(call[0]).toBe(dbUrl.hostname);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("has no network call in any senders code path", () => {
    const root = join(fileURLToPath(import.meta.url), "..", "..", "..", "..");
    const walk = (path: string): string[] =>
      statSync(path).isDirectory() ? readdirSync(path).flatMap((name) => walk(join(path, name))) : [path];
    const files = [
      "packages/core/src/unsubscribe.ts", "packages/db/src/senders.ts", "packages/db/src/sender-archive.ts",
      "apps/worker/src/features/senders.ts", ...walk(join(root, "apps/web/app/api/senders")).map((file) => file.slice(root.length + 1)),
    ];
    expect(files.length).toBeGreaterThan(6);
    for (const file of files) {
      const source = readFileSync(join(root, file), "utf8");
      expect(source, file).not.toMatch(/\bfetch\s*\(|node:https?|node:net|node:tls|node:dns|undici|XMLHttpRequest|WebSocket|\bimport\s*\(/);
    }
  });
});
