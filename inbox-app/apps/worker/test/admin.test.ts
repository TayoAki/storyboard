import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { enqueue, flagOn, listWorkers, migrationState, pauseMailbox, requeueStale, resumeMailbox, retryJobAsOperator, runOne, serviceNumbers, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { reportWorker, workerStopped } from "../src/features/admin";
import { ACCOUNT, actionsFor, addRule, deliver, engineFor, fakePlanner, handlersFor, mailbox, reset, sent, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => { await reset(db); await db.query("delete from admin_workers"); });
afterAll(() => db.close());

const by = { id: "operator", email: "boss@service.test" };
const why = "Support request 12";
const SECOND = "acct_second";
const secondMailbox = () => db.query("insert into mail_accounts (id, user_id, provider, email) values ($1, 'user_test', 'sandbox', 'second@mycompany.com')", [SECOND]);
const pause = (mailboxId = ACCOUNT) => pauseMailbox(db, by, { mailboxId, message: "We are looking into it.", reason: why });
const resume = (mailboxId = ACCOUNT) => resumeMailbox(db, by, { mailboxId, reason: why });
/** Runs everything that is due, at most `limit` rounds. */
async function drain(handlers = handlersFor(engineFor(db, fakePlanner())), limit = 40) {
  let ran = 0;
  for (let round = 0; round < limit; round++) if (await runOne(db, handlers)) ran++;
  return ran;
}
const job = async (key: string) => (await db.query("select * from jobs where key = $1", [key]))[0];

describe("a paused mailbox", () => {
  it("has nothing started for it, and everything afterwards", async () => {
    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "archive", params: {} }] as never });
    const before = await deliver(db, { from: "a@shop.example", subject: "Your receipt", body: "x" });
    await pause();
    const during = await deliver(db, { from: "a@shop.example", subject: "Second receipt", body: "x" });
    expect(await drain()).toBe(0);
    expect([(await mailbox(db, before))!.archived, (await mailbox(db, during))!.archived]).toEqual([false, false]);
    expect(await db.query("select 1 from decisions")).toEqual([]);
    expect(await db.query("select attempts, status, held_run_at is not null as held from jobs")).toEqual([{ attempts: 0, status: "queued", held: true }, { attempts: 0, status: "queued", held: true }]);
    expect((await serviceNumbers(db)).held).toBe(2);
    await resume();
    expect(await drain()).toBeGreaterThanOrEqual(2);
    expect([(await mailbox(db, before))!.archived, (await mailbox(db, during))!.archived]).toEqual([true, true]);
  });

  it("does not hold up other mailboxes, even with a long queue in front", async () => {
    await secondMailbox();
    await pause();
    for (let index = 0; index < 60; index++) await enqueue(db, { type: "try", key: `held:${index}`, payload: { accountId: ACCOUNT } });
    await enqueue(db, { type: "try", key: "free", payload: { accountId: SECOND } });
    await enqueue(db, { type: "try", key: "nobody", payload: {} });
    const seen: string[] = [];
    await drain({ try: async (entry: any) => { seen.push(entry.key); } } as never, 4);
    expect(seen.sort()).toEqual(["free", "nobody"]);
  });

  it("gives every job its own time back, and leaves work planned for later alone", async () => {
    await enqueue(db, { type: "try", key: "one", payload: { accountId: ACCOUNT } });
    await enqueue(db, { type: "try", key: "later", payload: { accountId: ACCOUNT } });
    await db.query("update jobs set run_at = '2020-01-01T00:00:00Z' where key = 'one'");
    await db.query("update jobs set run_at = '2090-01-01T00:00:00Z' where key = 'later'");
    await pause();
    // A pause longer than the hour a held job is moved ahead: it comes due again, and is held again.
    for (let round = 0; round < 3; round++) {
      expect(await drain({ try: async () => { throw new Error("must not run"); } } as never, 3)).toBe(0);
      await db.query("update jobs set run_at = now() - interval '1 second' where held_run_at is not null");
    }
    await resume();
    expect((await job("one")).run_at.toISOString()).toBe("2020-01-01T00:00:00.000Z");
    expect((await job("later")).run_at.toISOString()).toBe("2090-01-01T00:00:00.000Z");
    expect(await db.query("select 1 from jobs where held_run_at is not null")).toEqual([]);
  });

  it("holds a job that a running one queues, one that is tried again and one put back after a crash", async () => {
    await enqueue(db, { type: "first", key: "first", payload: { accountId: ACCOUNT } });
    await enqueue(db, { type: "fails", key: "fails", payload: { accountId: ACCOUNT } });
    const ran: string[] = [];
    const handlers = {
      first: async () => { ran.push("first"); await pause(); await enqueue(db, { type: "next", key: "next", payload: { accountId: ACCOUNT } }); },
      next: async () => { ran.push("next"); }, fails: async () => { ran.push("fails"); },
    } as never;
    await drain(handlers, 6);
    expect(ran).toEqual(["first"]);
    expect((await job("first")).status).toBe("done"); // what had started was allowed to finish
    await db.query("update jobs set status = 'running', locked_at = now() - interval '1 hour', held_run_at = null, run_at = now() where key = 'fails'");
    await requeueStale(db);
    await drain(handlers, 3);
    expect(ran).toEqual(["first"]);
    await resume();
    await drain(handlers, 6);
    expect(ran.sort()).toEqual(["fails", "first", "next"]);
  });

  it("many workers, pausing and resuming at once: nothing starts while paused, nothing is lost, nothing runs twice", async () => {
    const ran = new Map<string, number>();
    const total = 80;
    for (let index = 0; index < total; index++) await enqueue(db, { type: "try", key: `race:${index}`, payload: { accountId: ACCOUNT } });
    const handlers = { try: async (entry: any) => { ran.set(entry.key, (ran.get(entry.key) ?? 0) + 1); } } as never;
    let go = true;
    const workers = Array.from({ length: 4 }, async () => { while (go) if (!(await runOne(db, handlers))) await new Promise((done) => setTimeout(done, 2)); });
    for (let round = 0; round < 6; round++) {
      await pause();
      await new Promise((done) => setTimeout(done, 25)); // those claimed just before finish
      const now = ran.size;
      await new Promise((done) => setTimeout(done, 25));
      expect(ran.size).toBe(now);
      await resume();
      await new Promise((done) => setTimeout(done, 8));
    }
    for (let wait = 0; wait < 400 && ran.size < total; wait++) await new Promise((done) => setTimeout(done, 10));
    go = false;
    await Promise.all(workers);
    expect(ran.size).toBe(total);
    expect([...ran.values()].every((times) => times === 1)).toBe(true);
  });

  it("is forgotten with the mailbox", async () => {
    await pause();
    await db.query("delete from mail_accounts where id = $1", [ACCOUNT]);
    expect(await db.query("select 1 from admin_mailbox_pauses")).toEqual([]);
  });
});

describe("whose job is it", () => {
  it("knows every way the code names a mailbox in a job", () => {
    // Every key an enqueued payload is built from. A new one has to be added to admin_job_mailbox, or a pause would miss it.
    const known = ["accountId", "actionId", "batchId", "runId", "draftId", "followUpId", "messageId"];
    const sql = readFileSync(new URL("../../../packages/db/migrations/350_admin.sql", import.meta.url), "utf8");
    for (const key of known) expect(sql).toContain(`p ? '${key}'`);
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(`${dir}/${entry.name}`) : entry.name.endsWith(".ts") ? [`${dir}/${entry.name}`] : []));
    const files = ["packages/db/src", "apps/worker/src", "apps/web/lib", "apps/web/app"].flatMap((dir) => walk(fileURLToPath(new URL(`../../../${dir}`, import.meta.url))));
    const found: string[] = [];
    for (const file of files) for (const match of readFileSync(file, "utf8").matchAll(/\bkey: [^\n]*?payload: \{([^{}]*)\}|insert into jobs[\s\S]{0,400}?JSON\.stringify\(\{([^{}]*)\}/g)) found.push((match[1] ?? match[2])!.trim());
    expect(found.length).toBeGreaterThan(30);
    // Not the mailbox's own work: reading at Stripe what somebody pays. A paused mailbox must not keep a cancellation from being noticed.
    const billing = ["eventId", "customerId", "companyId"];
    for (const key of billing) expect(sql).not.toContain(`p ? '${key}'`);
    // Nor is giving the access to an app back: that happens for a mailbox that is paused, closed or gone too.
    const apps = ["connectionId"];
    const missing = found.filter((text) => ![...text.matchAll(/(?:^|,)\s*(\w+)/g)].some((entry) => [...known, ...billing, ...apps].includes(entry[1]!)));
    expect(missing).toEqual([]);
  });
});

describe("running a dead job again", () => {
  const kill = async (key: string) => { await db.query("update jobs set status = 'dead', finished_at = now(), last_error = 'fetch failed' where key = $1", [key]); return (await job(key)).id as string; };
  const again = async (key: string) => retryJobAsOperator(db, by, await kill(key), why);
  const sending = async () => {
    await addRule(db, { name: "Send", trustLevel: "auto_all", conditions: { subject: "hello" }, actions: [{ type: "forward", params: { to: "partner@other.example" } }] as never });
    const id = await deliver(db, { from: "a@shop.example", subject: "hello", body: "x" });
    await drain();
    const [action] = await actionsFor(db, id);
    return { message: id, action };
  };

  it("never sends an email twice, whatever state the first try was left in", async () => {
    const { action } = await sending();
    expect(action.tier).toBe(2);
    const outbound = async () => (await sent(db)).length;
    const start = await outbound();
    const key = `retry:${action.id}`;
    for (const [status, expected] of [["applied", "refused"], ["executing", "refused"], ["unknown", "refused"], ["failed", "refused"], ["rejected", "refused"], ["undone", "refused"], ["awaiting_approval", "refused"]] as const) {
      await db.query("update actions_log set status = $2 where id = $1", [action.id, status]);
      for (const type of ["execute-action", "run-scheduled-action"]) {
        await db.query("delete from jobs where key = $1", [key]);
        await enqueue(db, { type: type, key: key, payload: { actionId: action.id } });
        const result = await again(key);
        expect(result.ok ? "ok" : result.code, `${type} ${status}`).toBe(expected);
        await drain(undefined, 5);
      }
    }
    expect(await outbound()).toBe(start);
    // An email whose sending never started may be tried again, and goes out once however often it is pressed.
    await db.query("update actions_log set status = 'pending' where id = $1", [action.id]);
    await db.query("delete from jobs where key = $1", [key]);
    await enqueue(db, { type: "execute-action", key: key, payload: { actionId: action.id } });
    const id = await kill(key);
    await Promise.all([1, 2, 3].map(() => retryJobAsOperator(db, by, id, why)));
    await drain();
    expect(await outbound()).toBe(start + 1);
    expect((await again(key)).ok).toBe(false);
    await drain();
    expect(await outbound()).toBe(start + 1);
  });

  it("does not start over an email whose reply or forward may already be out", async () => {
    const { message, action } = await sending();
    await db.query("update actions_log set status = 'unknown' where id = $1", [action.id]);
    const [row] = await db.query("select key from jobs where type = 'process-message'");
    const before = (await sent(db)).length;
    const refused = await again(row.key);
    expect(refused).toMatchObject({ ok: false, code: "refused", message: expect.stringMatching(/may already have gone out/) });
    await db.query("update actions_log set status = 'applied' where id = $1", [action.id]);
    expect((await again(row.key)).ok).toBe(true);
    await drain();
    expect((await sent(db)).length).toBe(before);
    expect((await actionsFor(db, message)).length).toBe(1);
  });

  it("a draft that may have been sent is not sent again", async () => {
    const make = async (status: string) => {
      const id = `batch_${status}`;
      await db.query("insert into mailbox_batches (id, mail_account_id, kind, status) values ($1, $2, 'send', $3)", [id, ACCOUNT, status]);
      await enqueue(db, { type: "mailbox-send-draft", key: id, payload: { sendId: id } });
      return again(id);
    };
    const [check] = await db.query("select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'mailbox_batches'::regclass and conname like '%status%'");
    for (const status of ["sending", "unknown", "applied", "failed"].filter((word) => !check || check.def.includes(`'${word}'`))) expect((await make(status)).ok, status).toBe(false);
  });

  it("running a paused mailbox's job again keeps it held", async () => {
    await enqueue(db, { type: "categories-run", key: "held", payload: { accountId: ACCOUNT } });
    await pause();
    expect((await again("held")).ok).toBe(true);
    expect(await drain({ "categories-run": async () => { throw new Error("must not run"); } } as never, 3)).toBe(0);
    await resume();
    expect((await job("held")).status).toBe("queued");
  });
});

describe("the flag helper in the worker", () => {
  it("gives the safe default when the database fails, hangs or lacks the table", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = (query: () => Promise<any>) => ({ query }) as never;
    expect(await flagOn(broken(async () => { throw new Error("down"); }), "service-announcements", ACCOUNT)).toBe(true);
    const start = Date.now();
    expect(await flagOn(broken(() => new Promise(() => {})), "service-announcements", ACCOUNT)).toBe(true);
    expect(Date.now() - start).toBeLessThan(4000);
    expect(quiet).toHaveBeenCalledTimes(2);
    quiet.mockRestore();
  });
});

describe("the worker's report", () => {
  it("says it is alive, which settings it has without their values, and that it stopped", async () => {
    await reportWorker(db, "worker_1", { LLM_API_KEY: "MARKED-value", DATABASE_URL: "MARKED-value" });
    await reportWorker(db, "worker_1", { LLM_API_KEY: "MARKED-value" });
    const [worker] = await listWorkers(db);
    expect(worker).toMatchObject({ id: "worker_1", state: "running", settings: { LLM_API_KEY: true, COMPOSIO_API_KEY: false } });
    expect(JSON.stringify(await db.query("select * from admin_workers"))).not.toContain("MARKED");
    expect(worker!.migrations).toContain("350_admin.sql");
    expect(await migrationState(db)).toMatchObject({ missing: 0, compared: true });
    await db.query("delete from schema_migrations where name = '350_admin.sql'");
    expect(await migrationState(db)).toMatchObject({ missing: 1, rows: expect.arrayContaining([{ name: "350_admin.sql", applied_at: null, known: true }]) });
    await db.query("insert into schema_migrations (name) values ('350_admin.sql')");
    await db.query("update admin_workers set seen_at = now() - interval '2 minutes'");
    expect((await listWorkers(db))[0]!.state).toBe("lost");
    await workerStopped(db, "worker_1");
    expect((await listWorkers(db))[0]!.state).toBe("stopped");
  });
});
