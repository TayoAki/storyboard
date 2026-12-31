import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { addDays, localDay } from "@app/core";
import {
  addDigestItem, createDb, createDigest, DEFAULT_DIGEST_SETTINGS, deleteDigest, DIGEST_JOB, digestJobKey, getDigestDefinition, itemsOfRun, listDigestDefinitions, listDigests, migrate,
  requestUndo, runUntilEmpty, undoAllForDecision, updateDigest, upcomingDigests, waitingDigestItems, type Db, type DigestSettings,
} from "@app/db";
import type { MailProvider } from "@app/mail";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sendDailyDigest } from "../src/features/digest";
import { ACCOUNT, actionsFor, addRule, decisionFor, deliver, engineFor, fakePlanner, handlersFor, mailbox, OWNER, reset, sent, setupDb, TEST_URL } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const engine = (wrap?: (p: MailProvider) => MailProvider) => engineFor(db, fakePlanner(), wrap);
const drain = () => runUntilEmpty(db, handlersFor(engine()), { backoffSeconds: 0 });
const TODAY = localDay(new Date(), "UTC");
const at = (time: string, day = TODAY) => new Date(`${day}T${time}:00Z`);
/** Just after now: digests run "now", and items are added in real time. */
const soon = () => new Date(Date.now() + 1000);

async function digest(overrides: Partial<DigestSettings> = {}): Promise<string> {
  const saved = await createDigest(db, ACCOUNT, { ...DEFAULT_DIGEST_SETTINGS, name: "Main", enabled: true, sendWhenEmpty: true, ...overrides });
  if (!saved.ok) throw new Error(saved.reason);
  return saved.digest.id;
}
const settingsOf = async (id: string) => (await getDigestDefinition(db, ACCOUNT, id))!;
const send = (digestId: string, day = TODAY, now = soon(), wrap?: (p: MailProvider) => MailProvider) => sendDailyDigest(engine(wrap), { accountId: ACCOUNT, digestId, day }, now);
const newsRule = (name = "News", extra: object = {}) => addRule(db, { name, conditions: { subject: name.toLowerCase() }, actions: [{ type: "add_to_digest" }], ...extra });
const news = (subject = "News today") => deliver(db, { from: "editor@paper.test", subject, body: "x" });
const broken = (provider: MailProvider): MailProvider => Object.assign(Object.create(provider), { send: async () => { throw new Error("Mail server refused"); } });

describe("the add to digest action", () => {
  it("takes the email out of the inbox and lists it, by rule, in the next digest only", async () => {
    const id = await digest();
    await newsRule();
    await newsRule("Offers");
    const first = await news("News today");
    await news("News again");
    await deliver(db, { from: "shop@brand.test", subject: "Offers for you", body: "x" });
    await drain();
    expect(await mailbox(db, first)).toMatchObject({ archived: true });
    expect((await actionsFor(db, first))[0]).toMatchObject({ status: "applied", result: { digests: ["Main"], leftInbox: true } });

    await send(id);
    const [mail] = await sent(db);
    expect(mail.to_email).toBe(OWNER);
    expect(mail.subject).toContain("3 to read");
    expect(mail.body).toContain("News (2)\n- “News today” from editor@paper.test\n- “News again” from editor@paper.test");
    expect(mail.body).toContain("Offers (1)\n- “Offers for you” from shop@brand.test");
    const [run] = await listDigests(db, ACCOUNT);
    expect((await itemsOfRun(db, ACCOUNT, run!.id)).map((item) => item.subject)).toEqual(["News today", "News again", "Offers for you"]);

    await send(id, addDays(TODAY, 1), new Date(Date.now() + 86_400_000));
    expect((await sent(db))[1].body).not.toContain("News today");
  });

  it("can be undone until the digest is sent, and then not", async () => {
    const id = await digest();
    await newsRule();
    const undone = await news("News one");
    const kept = await news("News two");
    await drain();
    const action = async (message: string) => (await actionsFor(db, message))[0];
    expect(await requestUndo(db, (await action(undone)).id)).toBe(true);
    // Asked for but not carried out yet: a digest that goes out now already leaves it out.
    await send(id);
    expect((await sent(db))[0].body).not.toContain("News one");
    expect((await sent(db))[0].body).toContain("News two");
    await drain();
    expect(await mailbox(db, undone)).toMatchObject({ archived: false });
    expect(await action(undone)).toMatchObject({ status: "undone" });

    expect(await requestUndo(db, (await action(kept)).id)).toBe(false);
    expect(await undoAllForDecision(db, ACCOUNT, (await decisionFor(db, kept)).id)).toMatchObject({ requested: [], notUndone: [{ reason: "The digest that lists it was already sent." }] });
    expect(await mailbox(db, kept)).toMatchObject({ archived: true });
  });

  it("leaves the email in the inbox when no digest would list it, and still remembers it", async () => {
    await digest({ enabled: false });
    const other = await newsRule("Other");
    await digest({ name: "Only other", ruleScope: "chosen", ruleIds: [other] });
    await newsRule();
    const message = await news();
    await drain();
    expect(await mailbox(db, message)).toMatchObject({ archived: false });
    const waiting = async () => waitingDigestItems(db, ACCOUNT, await listDigestDefinitions(db, ACCOUNT));
    expect(await waiting()).toMatchObject([{ subject: "News today", digestIds: [] }]);
    // Undo must not "restore" what never moved.
    await db.query("update sandbox_messages set archived = true where id = $1", [message]); // the user filed it themselves
    expect(await requestUndo(db, (await actionsFor(db, message))[0].id)).toBe(true);
    await drain();
    expect(await mailbox(db, message)).toMatchObject({ archived: true });
    expect(await waiting()).toEqual([]);
  });

  it("gives the same answer when it is retried, so undo still puts the email back", async () => {
    const id = await digest();
    await newsRule();
    const message = await news();
    let failures = 1;
    const flaky = (provider: MailProvider): MailProvider => Object.assign(Object.create(provider), {
      archive: async (m: string) => { const done = await provider.archive(m); if (failures-- > 0) throw new Error("lost the answer"); return done; },
    });
    await runUntilEmpty(db, handlersFor(engine(flaky)), { backoffSeconds: 0 });
    const [action] = await actionsFor(db, message);
    expect(action).toMatchObject({ status: "applied", result: { leftInbox: true } });
    expect(await db.query("select 1 from digest_items")).toHaveLength(1);
    await updateDigest(db, ACCOUNT, id, { ...(await settingsOf(id)), enabled: false });
    expect(await addDigestItem(db, ACCOUNT, action.id, { from: "x", subject: "x", inInbox: false })).toMatchObject({ leaveInbox: true });
    await requestUndo(db, action.id);
    await drain();
    expect(await mailbox(db, message)).toMatchObject({ archived: false });
  });

  it("loses nothing when a digest fails or is interrupted: the items go into the next one", async () => {
    const id = await digest();
    await newsRule();
    const message = await news();
    await drain();
    await send(id, addDays(TODAY, -1), soon(), broken);
    expect(await listDigests(db, ACCOUNT)).toMatchObject([{ status: "failed" }]);
    expect(await requestUndo(db, (await actionsFor(db, message))[0].id)).toBe(true); // not sent, so still undoable
    await db.query("delete from jobs where type = 'undo-action'");
    await send(id);
    expect((await sent(db)).map((mail) => mail.body.includes("News today"))).toEqual([true]);
  });
});

describe("several digests", () => {
  it("each lists its own rules, counts only their mail, and does not repeat old items to a new digest", async () => {
    const newsId = await newsRule();
    const offersId = await newsRule("Offers");
    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });
    const paper = await digest({ name: "Paper", ruleScope: "chosen", ruleIds: [newsId, "rule_not_mine"] });
    expect((await settingsOf(paper)).ruleIds).toEqual([newsId]);
    const everything = await digest({ name: "Everything" });
    await news();
    await deliver(db, { from: "shop@brand.test", subject: "Offers", body: "x" });
    await deliver(db, { from: "shop@brand.test", subject: "Your receipt", body: "x" });
    await drain();
    await send(paper);
    await send(everything);
    const [one, two] = await sent(db);
    expect(one.subject).toMatch(/^Paper for /);
    expect(one.body).toContain("1 email looked at");
    expect(one.body).toContain("News today");
    expect(one.body).not.toMatch(/Offers|Receipts/);
    expect(two.body).toContain("3 emails looked at");
    for (const text of ["News today", "Offers (1)", "Receipts: 1 email"]) expect(two.body).toContain(text);

    // Made a week later: the earlier mail was reported already.
    await db.query("update digest_items set added_at = added_at - interval '7 days'");
    const late = await digest({ name: "Late", ruleScope: "chosen", ruleIds: [offersId] });
    await send(late);
    expect((await sent(db))[2].body).toContain("No emails were saved for this digest.");
  });

  it("sends each digest exactly once a day, whatever runs at the same time", async () => {
    const a = await digest({ name: "A" });
    const b = await digest({ name: "B" });
    await newsRule();
    await news();
    await drain();
    await Promise.all([a, b, a, b, a, b].map((id) => send(id)));
    expect((await sent(db)).map((mail) => mail.subject.slice(0, 1)).sort()).toEqual(["A", "B"]);
    await send(a);
    expect(await sent(db)).toHaveLength(2);
    // Both went out, each with the item, and each has one job for its next day.
    expect((await sent(db)).every((mail) => mail.body.includes("News today"))).toBe(true);
    expect([...(await upcomingDigests(db, ACCOUNT)).keys()].sort()).toEqual([a, b].sort());
    expect(await db.query("select 1 from jobs where type = $1 and status = 'queued'", [DIGEST_JOB])).toHaveLength(2);
  });

  it("keeps to its days of the week and covers the days in between", async () => {
    const monday = "2026-03-09";
    const id = await digest({ name: "Weekly", weekdays: [1], sendTime: "08:00" });
    await updateDigest(db, ACCOUNT, id, await settingsOf(id), at("07:00", monday));
    expect((await upcomingDigests(db, ACCOUNT)).get(id)).toEqual({ day: monday, runAt: at("08:00", monday) });
    await send(id, monday, at("08:00", monday));
    expect((await upcomingDigests(db, ACCOUNT)).get(id)).toEqual({ day: addDays(monday, 7), runAt: at("08:00", addDays(monday, 7)) });
    // A few minutes late the next week: still joins up with the last one.
    await send(id, addDays(monday, 7), at("08:20", addDays(monday, 7)));
    const [latest, first] = await listDigests(db, ACCOUNT);
    expect(first!.period_start).toEqual(at("08:00", addDays(monday, -7)));
    expect(latest!.period_start).toEqual(first!.period_end);
  });

  it("goes on the next day when the mailbox was disconnected at sending time", async () => {
    const id = await digest();
    await db.query("update mail_accounts set status = 'needs_reconnect'");
    await db.query("delete from jobs");
    await send(id);
    expect(await sent(db)).toHaveLength(0);
    expect((await upcomingDigests(db, ACCOUNT)).has(id)).toBe(true);
  });

  it("refuses a taken name, too many digests and another account's id; deleting keeps the history", async () => {
    const id = await digest({ name: "News" });
    expect(await createDigest(db, ACCOUNT, { ...DEFAULT_DIGEST_SETTINGS, name: " news " })).toMatchObject({ ok: false, code: "name_taken" });
    expect(await updateDigest(db, "acct_other", id, await settingsOf(id))).toMatchObject({ ok: false, code: "not_found" });
    expect(await deleteDigest(db, "acct_other", id)).toBe(false);
    for (let index = 0; index < 9; index++) await digest({ name: `D${index}`, enabled: false });
    expect(await createDigest(db, ACCOUNT, { ...DEFAULT_DIGEST_SETTINGS, name: "One more" })).toMatchObject({ ok: false, code: "too_many" });
    await send(id);
    expect(await deleteDigest(db, ACCOUNT, id)).toBe(true);
    expect((await listDigests(db, ACCOUNT)).map((run) => [run.digest_id, run.digest_name, run.status])).toEqual([[null, "News", "sent"]]);
    expect(await db.query("select 1 from jobs where type = $1 and status = 'queued'", [DIGEST_JOB])).toHaveLength(0);
    await send(id); // a job that was already running
    expect(await sent(db)).toHaveLength(1);
  });
});

describe("moving the single digest's settings", () => {
  it("keeps every setting, the history, today's guarantee and the waiting job", async () => {
    const dir = fileURLToPath(new URL("../../../packages/db/migrations", import.meta.url));
    const old = createDb(TEST_URL);
    try {
      await old.query("drop schema public cascade; create schema public; create table schema_migrations (name text primary key, applied_at timestamptz not null default now())");
      for (const file of readdirSync(dir).filter((name) => name.endsWith(".sql") && name < "185").sort()) {
        await old.query(readFileSync(join(dir, file), "utf8"));
        await old.query("insert into schema_migrations (name) values ($1)", [file]);
      }
      await old.query("insert into users (id, email) values ('u', 'u@x.test')");
      await old.query("insert into mail_accounts (id, user_id, provider, email) values ('acct_test', 'u', 'sandbox', $1), ('acct_tried', 'u', 'sandbox', 'b@x.test'), ('acct_none', 'u', 'sandbox', 'c@x.test')", [OWNER]);
      await old.query("insert into digest_settings (mail_account_id, enabled, send_time, timezone, sections, send_when_empty) values ('acct_test', true, '07:15', 'Asia/Tokyo', '{waiting,leads}', true)");
      const day = localDay(new Date(), "Asia/Tokyo");
      await old.query(
        `insert into digests (id, mail_account_id, kind, day, status, recipient, period_end) values ('run_today', 'acct_test', 'daily', $1, 'sent', $2, now()), ('run_before', 'acct_test', 'daily', $1::date - 1, 'sent', $2, now()),
           ('run_test', 'acct_tried', 'test', $1, 'queued', 'b@x.test', null)`, [day, OWNER]);
      const next = addDays(day, 1);
      await old.query("insert into jobs (type, key, payload, run_at) values ('send-digest', $1, $2, now() + interval '1 day'), ('send-test-digest', 'digest-test:acct_tried:run_test', '{\"accountId\": \"acct_tried\", \"digestId\": \"run_test\"}', now())",
        [`digest:acct_test:${next}`, JSON.stringify({ accountId: "acct_test", day: next })]);

      expect(await migrate(old)).toEqual(expect.arrayContaining(["185_scheduled_and_lab_matches.sql", "186_digests.sql"]));

      const [moved, ...others] = await listDigestDefinitions(old, "acct_test");
      expect(others).toEqual([]);
      expect(moved).toMatchObject({
        id: "digest_acct_test", name: "Daily digest", enabled: true, sendTime: "07:15", timezone: "Asia/Tokyo", sections: ["items", "waiting", "leads"], sendWhenEmpty: true,
        weekdays: [0, 1, 2, 3, 4, 5, 6], ruleScope: "all", ruleIds: [],
      });
      expect(await listDigestDefinitions(old, "acct_tried")).toMatchObject([{ enabled: false, name: "Daily digest" }]);
      expect(await listDigestDefinitions(old, "acct_none")).toEqual([]);
      expect((await listDigests(old, "acct_test", 10, moved!.id)).map((run) => run.id).sort()).toEqual(["run_before", "run_today"]);

      const [job] = await old.query("select key, payload, status from jobs where type = 'send-digest'");
      expect(job).toEqual({ key: digestJobKey(moved!.id, next), payload: { accountId: "acct_test", digestId: moved!.id, day: next }, status: "queued" });
      // Today's already went out: running it again sends nothing. The test that was queued is still delivered.
      const handlers = handlersFor(engineFor(old, fakePlanner()));
      await sendDailyDigest(engineFor(old, fakePlanner()), { accountId: "acct_test", digestId: moved!.id, day });
      expect(await sent(old)).toHaveLength(0);
      await runUntilEmpty(old, handlers, { backoffSeconds: 0 });
      expect((await sent(old)).map((mail) => mail.to_email)).toEqual(["b@x.test"]);
    } finally {
      await old.close();
      await db.query("drop schema public cascade; create schema public;");
      await migrate(db);
    }
  });
});
