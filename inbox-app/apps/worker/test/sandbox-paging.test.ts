import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachToSandboxMessage, createSandboxStore, fillSandboxWithSamples, type Db } from "@app/db";
import { SandboxMailProvider, THREAD_VIEWS, type ListThreadsInput, type SandboxMessage, type ThreadFilter } from "@app/mail";
import { ACCOUNT, OWNER, reset, setupDb } from "./harness";

/** The sandbox used to read the whole mailbox for every page. It now picks the page in SQL: same answers, checked against the old way. */
let db: Db;
let inSql: SandboxMailProvider;
let inMemory: SandboxMailProvider;
let seed = 11;
const random = (n: number) => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0, Math.floor((seed / 4294967296) * n));
const pick = <T>(list: readonly T[]): T => list[random(list.length)]!;

const NAMES = [null, "Dana Reyes", "İpek ŞAHİN", "ΟΔΥΣΣΕΥΣ", "Zoë Müller", "STRASSE Straße", "Kelvin \u212a", "王小明"];
const PEOPLE = ["dana@acme.test", "ipek@şirket.test", "BILLING@Shop.test", "news@list.test", "zoe@acme.test"];
const WORDS = ["Quote", "INVOICE", "straße", "Ünal", "ΣΊΣΥΦΟΣ", "\u212aelvin", "100%", "under_score", "back\\slash", "it's", "emoji 🎉", "İstanbul", "plain"];

beforeAll(async () => {
  db = await setupDb();
  await reset(db);
  const store = createSandboxStore(db, ACCOUNT);
  const base = Date.parse("2026-03-01T10:00:00Z");
  for (let n = 0; n < 420; n++) {
    const kind = pick(["inbound", "inbound", "inbound", "sent", "draft"] as const);
    const id = `m${n}`;
    const message: SandboxMessage = {
      id, threadId: `t${pick(["", "A", "a", "_", "-"])}${random(150)}`, kind, fromName: kind === "inbound" ? pick(NAMES) : null, fromEmail: kind === "inbound" ? pick(PEOPLE) : OWNER,
      toEmail: kind === "inbound" ? OWNER : pick(PEOPLE), ...(random(3) ? { toEmails: random(4) ? [pick(PEOPLE), OWNER] : [] } : {}), cc: random(4) ? [] : [pick(PEOPLE)],
      subject: `${pick(WORDS)} ${pick(WORDS)}`, body: Array.from({ length: random(30) }, () => pick(WORDS)).join(" "), labels: random(3) ? [] : [pick(["Work", "work", "Überblick"]), "All"].slice(0, 1 + random(2)),
      archived: random(2) === 0, isRead: random(2) === 0, starred: random(6) === 0, authPass: true,
      // Few distinct moments, so that many conversations share one.
      createdAt: new Date(base + random(60) * 60_000),
    };
    await store.insert(message);
    if (random(5) === 0) await attachToSandboxMessage(db, ACCOUNT, id, [{ id: "f", name: "a.pdf", type: "application/pdf", content: Buffer.alloc(100 + random(4000)) }]);
  }
  // Postgres keeps microseconds, JavaScript does not: such times must not upset the order.
  await db.query("update sandbox_messages set created_at = created_at + (random() * 900 || ' microseconds')::interval");
  await db.query("update sandbox_messages set spam = true where id in (select id from sandbox_messages order by id limit 12)");
  await db.query("update sandbox_messages set trashed = true where id in (select id from sandbox_messages where kind <> 'draft' order by md5(id) limit 60)");
  const { pageThreads: _sql, labels: _labels, ...whole } = store;
  inSql = new SandboxMailProvider(store, OWNER);
  inMemory = new SandboxMailProvider(whole, OWNER);
}, 60_000);
afterAll(() => db.close());

/** Every page of a list, following the cursor. */
async function read(provider: SandboxMailProvider, input: ListThreadsInput) {
  const pages = [];
  let cursor: string | undefined;
  do {
    const page = await provider.listThreads({ ...input, cursor });
    pages.push(page);
    cursor = page.nextCursor ?? undefined;
  } while (cursor && pages.length < 200);
  return pages;
}
async function same(input: ListThreadsInput) {
  const sql = await read(inSql, input);
  expect(sql, JSON.stringify(input)).toEqual(await read(inMemory, input));
  return sql.reduce((sum, page) => sum + page.threads.length, 0);
}

describe("paging the sandbox in SQL", () => {
  it("gives the same pages for every view, page size and label", async () => {
    for (const view of THREAD_VIEWS) for (const limit of [1, 7, 100]) expect(await same({ view, limit })).toBeGreaterThan(0);
    for (const label of ["Work", "work", "Überblick", "All", "none"]) await same({ view: "all", label, limit: 9 });
    expect(await inSql.listLabels()).toEqual(await inMemory.listLabels());
  }, 60_000);

  it("finds the same words, whatever their letters", async () => {
    let found = 0;
    for (const word of [...WORDS, ...PEOPLE, "DANA", "şahin", "οδυσσευς", "σίσυφος", "kelvin", "i\u0307stanbul", "istanbul", "strasse", "%", "_", "\\", "'", "🎉", "小", "acme.test", "nothing like it", "e q"]) found += await same({ view: pick(THREAD_VIEWS), query: word, limit: 11 });
    expect(found).toBeGreaterThan(300);
  });

  it("applies the same filters, together and turned around", async () => {
    const day = (n: number) => new Date(Date.parse("2026-03-01T10:00:00Z") + n * 60_000);
    const filter = (): ThreadFilter => ({
      ...(random(3) ? {} : { from: random(2) ? [pick(PEOPLE).toUpperCase(), " ZOË "] : ["acme"] }), ...(random(4) ? {} : { to: [pick(PEOPLE)] }), ...(random(4) ? {} : { subject: pick(WORDS) }),
      ...(random(3) ? {} : { after: day(random(60)) }), ...(random(3) ? {} : { before: day(random(60)) }), ...(random(6) ? {} : { label: "Work" }), ...(random(4) ? {} : { hasAttachment: true }),
      ...(random(4) ? {} : { minSize: random(3000) }), ...(random(4) ? {} : { unread: true }), ...(random(6) ? {} : { starred: true }),
    });
    let found = 0;
    for (let round = 0; round < 120; round++) {
      found += await same({ view: pick(THREAD_VIEWS), limit: 5 + random(40), filter: filter(), ...(random(3) ? {} : { exclude: [filter(), filter()] }), ...(random(5) ? {} : { query: pick(WORDS) }) });
    }
    expect(found).toBeGreaterThan(300);
  }, 60_000);

  it("refuses a cursor it did not give out, and stays quick on a large mailbox", async () => {
    await expect(inSql.listThreads({ view: "inbox", cursor: "nonsense" })).rejects.toThrow("Invalid cursor");
    const [account] = await db.query("select * from mail_accounts where id = $1", [ACCOUNT]);
    await fillSandboxWithSamples(db, account, { threads: 2000 });
    await same({ view: "inbox", limit: 100 });
    const time = async (provider: SandboxMailProvider) => { const at = performance.now(); for (let i = 0; i < 3; i++) await provider.listThreads({ view: "inbox", limit: 50 }); return (performance.now() - at) / 3; };
    const [sql, memory] = [await time(inSql), await time(inMemory)];
    console.log(`one page of 2,000 conversations: ${sql.toFixed(0)} ms in SQL, ${memory.toFixed(0)} ms before`);
    expect(sql).toBeLessThan(memory);
  }, 60_000);
});
