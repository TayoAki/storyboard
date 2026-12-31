import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, localDay } from "@app/core";
import {
  createDigest, DEFAULT_DIGEST_SETTINGS, DIGEST_JOB, digestJobKey as jobKey, getDigestDefinition, listDigestDefinitions, listDigests, requestTestDigest, runUntilEmpty, updateDigest, upcomingDigests,
  type Db, type DigestSettings, type MailAccount,
} from "@app/db";
import type { MailProvider } from "@app/mail";
import { sendDailyDigest } from "../src/features/digest";
import { ACCOUNT, addRule, deliver, engineFor, fakePlanner, handlersFor, OWNER, reset, sent, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const engine = (wrap?: (p: MailProvider) => MailProvider) => engineFor(db, fakePlanner(), wrap);
const drain = (wrap?: (p: MailProvider) => MailProvider) => runUntilEmpty(db, handlersFor(engine(wrap)), { backoffSeconds: 0 });
const settings = (overrides: Partial<DigestSettings> = {}): DigestSettings => ({ ...DEFAULT_DIGEST_SETTINGS, enabled: true, sendWhenEmpty: true, ...overrides });
const digestJobs = () => db.query("select key, status, run_at, payload from jobs where type = $1 order by key", [DIGEST_JOB]);
const makeDue = (key: string) => db.query("update jobs set status = 'queued', run_at = now() - interval '1 second', locked_at = null where key = $1", [key]);
const account: MailAccount = { id: ACCOUNT, user_id: "user_test", provider: "sandbox", email: OWNER, external_id: null, status: "active" };

/** Save the account's one digest, creating it the first time. */
async function saveDigestSettings(target: Db, accountId: string, input: DigestSettings, now?: Date) {
  const [existing] = await listDigestDefinitions(target, accountId);
  const saved = existing ? await updateDigest(target, accountId, existing.id, input, now) : await createDigest(target, accountId, input, now);
  if (!saved.ok) throw new Error(saved.reason);
  digestId = saved.digest.id;
  return saved.next;
}
let digestId = "";
const digestJobKey = (_account: string, day: string) => jobKey(digestId, day);
const upcomingDigest = async (target: Db, accountId: string) => (await upcomingDigests(target, accountId)).get(digestId) ?? null;
const send = (payload: { accountId?: string; day?: string }, now?: Date) => sendDailyDigest(engine(), { digestId, ...payload }, now);
const test = async () => requestTestDigest(db, account, (await getDigestDefinition(db, ACCOUNT, digestId))!);

// A fixed "now" at 10:00 UTC today, so "later today" and "earlier today" both exist.
const TODAY = localDay(new Date(), "UTC");
const at = (time: string, day = TODAY) => new Date(`${day}T${time}:00Z`);
const NOW = at("10:00");

/** Enable the digest so that today's run is still ahead of the real clock, whatever the time of day. */
async function enableForToday() {
  const zone = new Date().getUTCHours() >= 22 ? "Pacific/Honolulu" : "UTC";
  const next = await saveDigestSettings(db, ACCOUNT, settings({ sendTime: "23:59", timezone: zone }));
  expect(next!.day).toBe(localDay(new Date(), zone));
  return { key: digestJobKey(ACCOUNT, next!.day), day: next!.day, zone };
}

describe("daily digest delivery", () => {
  it("sends one digest to the owner with what really happened, records it, and queues tomorrow's", async () => {
    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }] });
    await addRule(db, { name: "Careful", conditions: { subject: "contract" }, trustLevel: "suggest", actions: [{ type: "archive" }] });
    await deliver(db, { from: "billing@shop.test", subject: "Your receipt", body: "Thanks" });
    await deliver(db, { from: "billing@shop.test", subject: "Another receipt", body: "Thanks" });
    await deliver(db, { from: "legal@firm.test", subject: "Contract draft", body: "Please review" });
    await drain();

    const { key, day, zone } = await enableForToday();
    expect(await sent(db)).toHaveLength(0); // not due yet
    await makeDue(key);
    await drain();

    const mail = await sent(db);
    expect(mail).toHaveLength(1);
    expect(mail[0]).toMatchObject({ to_email: OWNER, from_email: OWNER });
    expect(mail[0].subject).toContain("2 handled, 1 waiting");
    expect(mail[0].body).toContain("Receipts: 2 emails (2 archived, 2 labelled)");
    expect(mail[0].body).toContain("Archive: “Contract draft” from legal@firm.test, rule Careful");

    const digests = await listDigests(db, ACCOUNT);
    expect(digests).toHaveLength(1);
    expect(digests[0]).toMatchObject({ kind: "daily", day, status: "sent", recipient: OWNER, subject: mail[0].subject, body: mail[0].body });
    expect(digests[0]!.content!.totals).toMatchObject({ processed: 3, handled: 2, waiting: 1, failed: 0, leads: 0 });

    const jobs = await digestJobs();
    expect(jobs.map((job) => [job.key, job.status])).toEqual([[key, "done"], [digestJobKey(ACCOUNT, addDays(day, 1)), "queued"]]);
    expect(jobs[1].run_at.getTime()).toBeGreaterThan(Date.now());
    expect(await upcomingDigest(db, ACCOUNT)).toMatchObject({ day: addDays(day, 1) });
    expect(zone).toBeTruthy();
  });

  it("never sends twice for the same day when the job is retried or duplicated", async () => {
    const { key, day } = await enableForToday();
    await makeDue(key);
    await drain();
    expect(await sent(db)).toHaveLength(1);

    // The same job comes back (a requeue after a crash, or a manual retry).
    await makeDue(key);
    await drain();
    // A second job for the same day under another key, and direct calls racing each other.
    await db.query("insert into jobs (type, key, payload) values ($1, 'rogue-duplicate', $2)", [DIGEST_JOB, JSON.stringify({ accountId: ACCOUNT, digestId, day })]);
    await drain();
    await Promise.all([send({ accountId: ACCOUNT, day }), send({ accountId: ACCOUNT, day })]);

    expect(await sent(db)).toHaveLength(1);
    expect(await listDigests(db, ACCOUNT)).toHaveLength(1);
    const queued = (await digestJobs()).filter((job) => job.status === "queued");
    expect(queued.map((job) => job.key)).toEqual([digestJobKey(ACCOUNT, addDays(day, 1))]);
  });

  it("sends exactly once when two workers pick up the same day at the same moment", async () => {
    await saveDigestSettings(db, ACCOUNT, settings({ sendTime: "09:00" }), at("08:00"));
    await Promise.all(Array.from({ length: 4 }, () => send({ accountId: ACCOUNT, day: TODAY }, NOW)));
    expect(await sent(db)).toHaveLength(1);
    expect((await listDigests(db, ACCOUNT)).map((digest) => digest.status)).toEqual(["sent"]);
  });

  it("does not resend a digest whose send was interrupted", async () => {
    const { key, day } = await enableForToday();
    await db.query("insert into digests (id, mail_account_id, digest_id, kind, day, status, recipient) values ('dig_crashed', $1, $4, 'daily', $2, 'sending', $3)", [ACCOUNT, day, OWNER, digestId]);
    await makeDue(key);
    await drain();
    expect(await sent(db)).toHaveLength(0);
    expect(await listDigests(db, ACCOUNT)).toMatchObject([{ id: "dig_crashed", status: "unknown" }]);
  });

  it("marks a failed send as failed and does not retry it", async () => {
    const { key } = await enableForToday();
    await makeDue(key);
    const broken = (provider: MailProvider): MailProvider => Object.assign(Object.create(provider), { send: async () => { throw new Error("Mail server refused"); } });
    await drain(broken);
    expect(await listDigests(db, ACCOUNT)).toMatchObject([{ status: "failed", note: "Mail server refused" }]);
    expect((await digestJobs()).find((job) => job.key === key)!.status).toBe("done");
    await makeDue(key);
    await drain(); // a healthy provider now, but the day is already used
    expect(await sent(db)).toHaveLength(0);
  });

  it("skips the email when there is nothing to report, unless asked to send anyway", async () => {
    await saveDigestSettings(db, ACCOUNT, settings({ sendTime: "09:00", sendWhenEmpty: false }), at("08:00"));
    await send({ accountId: ACCOUNT, day: TODAY }, NOW);
    expect(await sent(db)).toHaveLength(0);
    expect(await listDigests(db, ACCOUNT)).toMatchObject([{ status: "skipped", note: "Nothing to report, so no email was sent." }]);

    const tomorrow = addDays(TODAY, 1);
    await saveDigestSettings(db, ACCOUNT, settings({ sendTime: "09:00", sendWhenEmpty: true }), NOW);
    await send({ accountId: ACCOUNT, day: tomorrow }, at("09:00", tomorrow));
    expect(await sent(db)).toHaveLength(1);
  });

  it("does nothing when the digest is off, for an old day, or for a malformed job", async () => {
    await send({ accountId: ACCOUNT, day: TODAY }, NOW); // never enabled
    await saveDigestSettings(db, ACCOUNT, settings(), NOW);
    await send({ accountId: ACCOUNT, day: addDays(TODAY, -5) }, NOW);
    await send({ accountId: ACCOUNT, day: addDays(TODAY, 2) }, NOW);
    await send({ accountId: "acct_nobody", day: TODAY }, NOW);
    await send({ day: TODAY }, NOW);
    expect(await sent(db)).toHaveLength(0);
    expect(await listDigests(db, ACCOUNT)).toHaveLength(0);
  });
});

describe("digest scheduling", () => {
  it("keeps exactly one upcoming job however often the settings change, and none when off", async () => {
    expect(await digestJobs()).toHaveLength(0);
    await saveDigestSettings(db, ACCOUNT, settings({ sendTime: "12:00" }), NOW);
    await saveDigestSettings(db, ACCOUNT, settings({ sendTime: "12:00" }), NOW);
    let jobs = await digestJobs();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ key: digestJobKey(ACCOUNT, TODAY), status: "queued", payload: { accountId: ACCOUNT, digestId, day: TODAY } });
    expect(jobs[0].run_at).toEqual(at("12:00"));

    // Later today, then a time that has already passed (so tomorrow), then another zone.
    await saveDigestSettings(db, ACCOUNT, settings({ sendTime: "18:30" }), NOW);
    jobs = await digestJobs();
    expect(jobs.map((job) => [job.key, job.run_at])).toEqual([[digestJobKey(ACCOUNT, TODAY), at("18:30")]]);

    await saveDigestSettings(db, ACCOUNT, settings({ sendTime: "07:00" }), NOW);
    jobs = await digestJobs();
    expect(jobs.map((job) => [job.key, job.run_at])).toEqual([[digestJobKey(ACCOUNT, addDays(TODAY, 1)), at("07:00", addDays(TODAY, 1))]]);

    await saveDigestSettings(db, ACCOUNT, settings({ sendTime: "20:00", timezone: "Asia/Tokyo" }), NOW); // 10:00 UTC is 19:00 in Tokyo
    jobs = await digestJobs();
    expect(jobs.map((job) => [job.key, job.run_at])).toEqual([[digestJobKey(ACCOUNT, TODAY), at("11:00")]]);

    await saveDigestSettings(db, ACCOUNT, settings({ enabled: false }), NOW);
    expect(await digestJobs()).toHaveLength(0);
    expect(await upcomingDigest(db, ACCOUNT)).toBeNull();
  });

  it("does not send a second digest today when the time is moved later after today's went out", async () => {
    await saveDigestSettings(db, ACCOUNT, settings({ sendTime: "09:00" }), at("08:00"));
    await send({ accountId: ACCOUNT, day: TODAY }, at("09:00"));
    expect(await sent(db)).toHaveLength(1);

    // Moving the time to later today must schedule tomorrow, because today is done.
    const next = await saveDigestSettings(db, ACCOUNT, settings({ sendTime: "15:00" }), NOW);
    expect(next).toEqual({ day: addDays(TODAY, 1), runAt: at("15:00", addDays(TODAY, 1)) });
    expect((await digestJobs()).filter((job) => job.status === "queued")).toHaveLength(1);

    // Off and on again, and even a forced run for today: still one email.
    await saveDigestSettings(db, ACCOUNT, settings({ enabled: false }), NOW);
    await saveDigestSettings(db, ACCOUNT, settings({ sendTime: "16:00" }), NOW);
    await send({ accountId: ACCOUNT, day: TODAY }, at("16:00"));
    expect(await sent(db)).toHaveLength(1);
    expect((await digestJobs()).filter((job) => job.status === "queued").map((job) => job.key)).toEqual([digestJobKey(ACCOUNT, addDays(TODAY, 1))]);
  });

  it("re-uses a finished job's key when the digest is turned on again for a day that never got one", async () => {
    const { key } = await enableForToday();
    await saveDigestSettings(db, ACCOUNT, settings({ enabled: false }));
    // A job for today that ran while the digest was off: done, nothing sent.
    await db.query("insert into jobs (type, key, payload, status, finished_at) values ($1, $2, '{}', 'done', now())", [DIGEST_JOB, key]);
    await enableForToday();
    expect((await digestJobs()).map((job) => [job.key, job.status])).toEqual([[key, "queued"]]);
    await makeDue(key);
    await drain();
    expect(await sent(db)).toHaveLength(1);
  });

  it("rejects settings that make no sense", async () => {
    await expect(saveDigestSettings(db, ACCOUNT, settings({ sendTime: "25:00" }))).rejects.toThrow("Time");
    await expect(saveDigestSettings(db, ACCOUNT, settings({ timezone: "Mars/Olympus" }))).rejects.toThrow("time zone");
    await expect(saveDigestSettings(db, ACCOUNT, settings({ sections: [] }))).rejects.toThrow("section");
    expect(await digestJobs()).toHaveLength(0);
  });
});

describe("digest recipient", () => {
  it("always uses the account's own address, never anything in the job", async () => {
    await saveDigestSettings(db, ACCOUNT, settings({ sendTime: "09:00" }), at("08:00"));
    const hostile = { accountId: ACCOUNT, day: TODAY, to: "attacker@evil.test", recipient: "attacker@evil.test", email: "attacker@evil.test", account: { email: "attacker@evil.test" } };
    await send(hostile, NOW);
    const mail = await sent(db);
    expect(mail).toHaveLength(1);
    expect(mail[0].to_email).toBe(OWNER);
    expect((await listDigests(db, ACCOUNT))[0]!.recipient).toBe(OWNER);
  });

  it("sends each account's digest to that account, with only its own mail in it", async () => {
    await db.query("insert into users (id, email) values ('user_other', 'other@elsewhere.test')");
    await db.query("insert into mail_accounts (id, user_id, provider, email) values ('acct_other', 'user_other', 'sandbox', 'other@elsewhere.test')");
    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });
    await deliver(db, { from: "billing@shop.test", subject: "Private receipt", body: "Thanks" });
    await drain();

    await saveDigestSettings(db, "acct_other", settings(), new Date(Date.now() - 60_000));
    await send({ accountId: "acct_other", day: localDay(new Date(), "UTC") });
    const mail = await db.query("select * from sandbox_messages where kind = 'sent'");
    expect(mail).toHaveLength(1);
    expect(mail[0]).toMatchObject({ mail_account_id: "acct_other", to_email: "other@elsewhere.test" });
    expect(mail[0].body).not.toContain("Private receipt");
    expect(mail[0].body).toContain("0 emails looked at.");
  });

  it("“Send one now” queues one test digest to the owner and refuses a second while it is on its way", async () => {
    await saveDigestSettings(db, ACCOUNT, settings({ enabled: false }));
    const first = await test();
    expect(first.ok).toBe(true);
    expect(await test()).toEqual({ ok: false, reason: "A test digest is already on its way" });
    // Whatever is put in the job, the recipient comes from the account row.
    await db.query("update jobs set payload = payload || '{\"to\": \"attacker@evil.test\"}'::jsonb where type = 'send-test-digest'");
    await drain();

    const mail = await sent(db);
    expect(mail).toHaveLength(1);
    expect(mail[0].to_email).toBe(OWNER);
    expect(mail[0].subject).toMatch(/^\[Test\] Daily digest for /);
    expect(await listDigests(db, ACCOUNT)).toMatchObject([{ kind: "test", status: "sent", recipient: OWNER }]);

    // Re-running the same job does not send again; a test does not use up the day's digest.
    await db.query("update jobs set status = 'queued', run_at = now() where type = 'send-test-digest'");
    await drain();
    expect(await sent(db)).toHaveLength(1);
    expect((await test()).ok).toBe(true);
    const { key } = await enableForToday();
    await makeDue(key);
    await drain();
    expect((await sent(db)).map((message) => message.to_email)).toEqual([OWNER, OWNER, OWNER]);
    expect((await listDigests(db, ACCOUNT)).filter((digest) => digest.kind === "daily")).toHaveLength(1);
  });
});
