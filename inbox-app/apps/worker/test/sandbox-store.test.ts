import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSandboxStore, getAccount, mailReaderFor, type Db } from "@app/db";
import { SandboxMailProvider, type SandboxMessage } from "@app/mail";
import { ACCOUNT, OWNER, reset, setupDb } from "./harness";

/** The Postgres sandbox store behind the same provider the in-memory tests cover (packages/mail/test/sandbox-client.test.ts). */
let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => {
  await reset(db);
  await db.query("insert into users (id, email) values ('user_other', 'other@x.test')");
  await db.query("insert into mail_accounts (id, user_id, provider, email) values ('acct_other', 'user_other', 'sandbox', 'other@x.test')");
});
afterAll(() => db.close());

const T0 = Date.parse("2026-05-01T09:00:00Z");
async function put(id: string, minute: number, overrides: Partial<SandboxMessage> = {}, account = ACCOUNT) {
  const kind = overrides.kind ?? "inbound";
  await createSandboxStore(db, account).insert({
    id, threadId: `t_${id}`, kind, fromName: kind === "inbound" ? "Dana Reyes" : null, fromEmail: kind === "inbound" ? "dana@acme.test" : OWNER,
    toEmail: kind === "inbound" ? OWNER : "dana@acme.test", subject: `Subject ${id}`, body: `Body of ${id}`, labels: [], archived: false, isRead: false,
    starred: false, authPass: true, createdAt: new Date(T0 + minute * 60_000), ...overrides,
  });
}

describe("postgres sandbox store", () => {
  it("round-trips the new columns and reads rows written before they existed", async () => {
    await put("full", 1, { toEmails: [OWNER, "team@x.test"], cc: ["boss@x.test"], inReplyTo: "earlier", headers: { "List-Unsubscribe": "<https://brand.test/u>", "Auto-Submitted": "auto-replied" } });
    await put("plain", 2);
    const store = createSandboxStore(db, ACCOUNT);
    expect(await store.get("full")).toMatchObject({ toEmail: OWNER, toEmails: [OWNER, "team@x.test"], cc: ["boss@x.test"], inReplyTo: "earlier", headers: { "List-Unsubscribe": "<https://brand.test/u>", "Auto-Submitted": "auto-replied" } });
    // A row with none of the new fields behaves as one recipient, no cc, no headers.
    expect(await store.get("plain")).toMatchObject({ toEmails: [OWNER], cc: [], headers: {}, inReplyTo: null });

    const provider = new SandboxMailProvider(store, OWNER);
    expect(await provider.getMessage("full")).toMatchObject({ to: [OWNER, "team@x.test"], cc: ["boss@x.test"], headers: { listUnsubscribe: { url: "https://brand.test/u" }, autoSubmitted: "auto-replied" } });
    expect((await provider.getMessage("plain")).headers).toBeUndefined();
  });

  it("updates only the fields in the patch", async () => {
    await put("m", 1, { labels: ["Work"], starred: true });
    const store = createSandboxStore(db, ACCOUNT);
    const before = (await store.get("m"))!;
    await store.update("m", { archived: true, subject: "New subject" });
    expect(await store.get("m")).toEqual({ ...before, archived: true, subject: "New subject" });
    await store.update("m", {});
    await store.update("m", { labels: [], starred: false, isRead: true, kind: "sent", toEmail: "a@b.test", toEmails: ["a@b.test", "c@d.test"], cc: ["e@f.test"], body: "B", createdAt: new Date(T0) });
    expect(await store.get("m")).toMatchObject({ labels: [], starred: false, isRead: true, kind: "sent", toEmail: "a@b.test", toEmails: ["a@b.test", "c@d.test"], cc: ["e@f.test"], body: "B", createdAt: new Date(T0), archived: true });
  });

  it("lists threads, labels and a conversation through the read-only reader, one account at a time", async () => {
    await put("inbox1", 1, { labels: ["Work"] });
    await put("arch", 2, { archived: true, labels: ["Receipts"] });
    await put("c1", 3, { threadId: "conv" });
    await put("c2", 4, { threadId: "conv", kind: "sent" });
    await put("c3", 5, { threadId: "conv", kind: "draft" });
    await put("theirs", 6, { labels: ["Secret"] }, "acct_other");

    const reader = mailReaderFor(db, (await getAccount(db, ACCOUNT))!);
    expect(Object.keys(reader).sort()).toEqual(["getDraft", "getMessage", "getThread", "listLabels", "listRecentMessageIds", "listThreads"]);
    expect((await reader.listThreads({ view: "all" })).threads.map((t) => t.threadId)).toEqual(["conv", "t_arch", "t_inbox1"]);
    expect((await reader.listThreads({ view: "inbox" })).threads.map((t) => [t.threadId, t.messageCount, t.hasDraft, t.unread])).toEqual([["conv", 2, true, true], ["t_inbox1", 1, false, true]]);
    expect((await reader.listThreads({ view: "archived" })).threads.map((t) => t.threadId)).toEqual(["t_arch"]);
    const first = await reader.listThreads({ view: "all", limit: 2 });
    expect((await reader.listThreads({ view: "all", limit: 2, cursor: first.nextCursor! })).threads.map((t) => t.threadId)).toEqual(["t_inbox1"]);
    expect(await reader.listLabels()).toEqual([{ name: "Receipts", type: "user" }, { name: "Work", type: "user" }]);

    const thread = await reader.getThread("conv");
    expect(thread.messages.map((m) => m.id)).toEqual(["c1", "c2"]);
    expect(thread.drafts.map((d) => d.draftId)).toEqual(["c3"]);
    expect(await reader.getDraft("c3")).toMatchObject({ threadId: "conv" });

    // The other account's mail is invisible from here, and the other way round.
    await expect(reader.getThread("t_theirs")).rejects.toThrow("not found");
    await expect(reader.getMessage("theirs")).rejects.toThrow("not found");
    const other = mailReaderFor(db, (await getAccount(db, "acct_other"))!);
    expect((await other.listThreads({ view: "all" })).threads.map((t) => t.threadId)).toEqual(["t_theirs"]);
    expect(await other.listLabels()).toEqual([{ name: "Secret", type: "user" }]);
  });

  it("refuses an unknown provider and a Composio account without its configuration", async () => {
    const account = (await getAccount(db, ACCOUNT))!;
    expect(() => mailReaderFor(db, { ...account, provider: "imap" })).toThrow("Unknown mail provider");
    expect(() => mailReaderFor(db, { ...account, provider: "composio", external_id: null }, {})).toThrow("not configured");
    expect(Object.keys(mailReaderFor(db, { ...account, provider: "composio", external_id: "ca_1" }, { COMPOSIO_API_KEY: "k" })).sort()).toContain("listThreads");
  });
});
