import { createSandboxStore, attachToSandboxMessage, getMailPreferences, listMailTabs, setPictureSender, setSandboxHtml, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as addAbsence } from "@/app/api/mail/absences/route";
import { PUT as changeAbsence } from "@/app/api/mail/absences/[id]/route";
import { GET as allMailboxes } from "@/app/api/mail/all/route";
import { POST as block } from "@/app/api/mail/blocked/route";
import { POST as saveDraft } from "@/app/api/mail/drafts/route";
import { POST as fill } from "@/app/api/mail/extras-sample/route";
import { GET as find } from "@/app/api/mail/find/route";
import { POST as addIdentity } from "@/app/api/mail/identities/route";
import { GET as formatted } from "@/app/api/mail/messages/[id]/formatted/route";
import { GET as frame } from "@/app/api/mail/messages/[id]/frame/route";
import { GET as overview } from "@/app/api/mail/overview/route";
import { PUT as trust } from "@/app/api/mail/picture-senders/route";
import { GET as preferences, PUT as setPreferences } from "@/app/api/mail/preferences/route";
import { GET as searches, POST as addSearch } from "@/app/api/mail/searches/route";
import { POST as addSignature } from "@/app/api/mail/signatures/route";
import { DELETE as bringBack, PUT as moveSnooze } from "@/app/api/mail/snoozes/[id]/route";
import { POST as snooze } from "@/app/api/mail/snoozes/route";
import { PUT as orderTabs } from "@/app/api/mail/tabs/order/route";
import { GET as tabs, POST as addTab } from "@/app/api/mail/tabs/route";
import { GET as threads } from "@/app/api/mail/threads/route";
import { POST as translate } from "@/app/api/mail/translations/route";
import { POST as bringFile } from "@/app/api/mail/uploads/from-message/route";
import { ACCOUNT, call, jobsOfType, OTHER, OWNER, reset, setupDb } from "./helpers";

const fetched = vi.hoisted(() => ({ urls: [] as string[] }));
// The proxy itself is tested in packages/mail; here only whether it is asked.
vi.mock("@app/mail", async (original) => ({
  ...(await original<typeof import("@app/mail")>()),
  fetchPictures: async (urls: string[]) => { fetched.urls.push(...urls); return { pictures: new Map(urls.map((url) => [url, `data:image/png;base64,${Buffer.from("89504e470d0a1a0a", "hex").toString("base64")}`])), refused: [] }; },
}));

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => { await reset(db); fetched.urls = []; });
afterAll(() => db.close());

const NOBODY = { as: "nobody" } as const;
async function mail(id: string, more: Record<string, unknown> = {}, account = ACCOUNT) {
  await createSandboxStore(db, account).insert({
    id, threadId: `t_${id}`, kind: "inbound", fromName: null, fromEmail: "dana@acme.test", toEmail: OWNER, subject: `About ${id}`, body: "Hello", labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date(Date.now() - 60_000), ...more,
  } as Parameters<ReturnType<typeof createSandboxStore>["insert"]>[0]);
}
const names = (result: { json: any }) => result.json.threads.map((thread: any) => thread.threadId).sort();

describe("formatted email", () => {
  const HTML = `<p onclick="x()">Hi</p><script>steal()</script><a href="https://evil.test/login">https://bank.test</a><img src="https://pics.acme.test/a.png" width="300" height="100"><form action="https://evil.test"><input></form>`;
  beforeEach(async () => { await mail("m1"); await setSandboxHtml(db, ACCOUNT, "m1", HTML); });

  it("describes links and what was left out, without ever sending the original", async () => {
    const result = await call(formatted, { params: { id: "m1" } });
    expect(result.json).toMatchObject({ formatted: true, pictures: 1, picturesAllowed: true, picturesTrusted: false, canTrust: true, sender: "dana@acme.test" });
    expect(result.json.links[0]).toMatchObject({ host: "evil.test", warnings: [expect.any(String)] });
    expect(result.text).not.toMatch(/steal|onclick|<form/);
  });
  it("is a page that can do nothing, in its frame or opened by itself", async () => {
    const result = await call(frame, { params: { id: "m1" }, url: "/x" });
    const policy = result.headers.get("content-security-policy")!;
    expect(result.status).toBe(200);
    expect(policy).toMatch(/default-src 'none'/);
    expect(policy).toMatch(/(^|;)\s*sandbox\s*(;|$)/);
    expect(policy).not.toMatch(/https?:|unsafe-eval|allow-/);
    expect(result.headers.get("x-content-type-options")).toBe("nosniff");
    expect(result.headers.get("referrer-policy")).toBe("no-referrer");
    expect(result.headers.get("cache-control")).toMatch(/no-store/);
    expect(result.text).not.toMatch(/<script|onclick|<form|<input|href=|evil\.test"|pics\.acme/i);
    expect(fetched.urls).toEqual([]);
  });
  it("fetches pictures only when this app's own reader asks", async () => {
    const ask = (headers = {}) => call(frame, { params: { id: "m1" }, url: "/x?pictures=1", headers });
    await ask({ "sec-fetch-site": "cross-site" });
    await ask({ "sec-fetch-site": "same-site" });
    expect(fetched.urls).toEqual([]);
    const shown = await ask({ "sec-fetch-site": "same-origin" });
    expect(fetched.urls).toEqual(["https://pics.acme.test/a.png"]);
    expect(shown.text).toContain("data:image/png;base64,");
    await call(setPreferences, { method: "PUT", body: { pictures: "never" } });
    await ask({ "sec-fetch-site": "same-origin" });
    expect(fetched.urls).toHaveLength(1);
  });
  it("shows a trusted sender's pictures without asking, but not for an email that is not proven to be theirs", async () => {
    await call(trust, { method: "PUT", body: { email: "Dana@acme.test", show: true } });
    await mail("m2", { authPass: false });
    await setSandboxHtml(db, ACCOUNT, "m2", HTML);
    await call(frame, { params: { id: "m2" }, url: "/x" });
    expect(fetched.urls).toEqual([]);
    expect((await call(formatted, { params: { id: "m2" } })).json).toMatchObject({ picturesTrusted: false, canTrust: false });
    await call(frame, { params: { id: "m1" }, url: "/x" });
    expect(fetched.urls).toHaveLength(1);
    // Another mailbox's trust does not count here.
    await call(trust, { method: "PUT", body: { email: "dana@acme.test", show: false } });
    await setPictureSender(db, OTHER, "dana@acme.test", true);
    expect((await call(formatted, { params: { id: "m1" } })).json.picturesTrusted).toBe(false);
  });
  it("says so when there is no formatted version", async () => {
    await mail("m3");
    expect((await call(formatted, { params: { id: "m3" } })).json).toEqual({ formatted: false });
    expect((await call(frame, { params: { id: "m3" }, url: "/x" })).text).toContain("plain text only");
    expect((await call(trust, { method: "PUT", body: { email: "x", show: true } })).status).toBe(400);
    expect((await call(trust, { method: "PUT", body: { email: "a@b.test", show: true }, ...NOBODY })).status).toBe(401);
  });
});

describe("preferences", () => {
  it("keep whether newsletters are one row", async () => {
    expect((await call(preferences)).json.preferences.oneRow).toBe(true);
    expect((await call(setPreferences, { method: "PUT", body: { oneRow: false } })).json.preferences).toMatchObject({ oneRow: false, textSize: 100 });
    expect((await call(setPreferences, { method: "PUT", body: { textSize: 115 } })).json.preferences.oneRow).toBe(false);
  });
  it("change only what is sent, and refuse keys that clash", async () => {
    expect((await call(setPreferences, { method: "PUT", body: { textSize: 115, shortcuts: { archive: "q", star: "s" } } })).json.preferences).toMatchObject({ textSize: 115, bodyFormat: "plain", shortcuts: { archive: "q" } });
    expect((await call(setPreferences, { method: "PUT", body: { shortcuts: { archive: "s" } } })).status).toBe(400);
    for (const body of [null, { textSize: 99 }, { translateTo: "Klingon" }, { nothing: 1 }]) expect((await call(setPreferences, { method: "PUT", body })).status).toBe(400);
    expect((await call(preferences)).json.preferences.shortcuts).toEqual({ archive: "q" });
    expect((await getMailPreferences(db, "user_other")).textSize).toBe(100);
    expect((await call(preferences, NOBODY)).status).toBe(401);
  });
});

describe("search, tabs and saved searches", () => {
  beforeEach(async () => {
    await mail("a", { fromEmail: "dana@acme.test" });
    await mail("b", { fromEmail: "news@letters.test", isRead: true });
    await mail("c", { archived: true });
    await mail("theirs", {}, OTHER);
  });
  it("finds by conditions, only in this mailbox, and says what is wrong", async () => {
    expect(names(await call(find, { url: "/x?from=acme.test" }))).toEqual(["t_a", "t_c"]);
    expect(names(await call(find, { url: "/x?view=inbox&unread=1" }))).toEqual(["t_a"]);
    expect((await call(find, { url: "/x?after=yesterday" })).status).toBe(400);
    expect((await call(find, { url: "/x?q=x", ...NOBODY })).status).toBe(401);
  });
  it("splits the inbox into tabs, with everything else in the last", async () => {
    const made = await call(addTab, { body: { name: "Customers", search: { from: ["acme.test"] } } });
    expect(made.status).toBe(200);
    expect(names(await call(threads, { url: `/x?view=inbox&tab=${made.json.id}` }))).toEqual(["t_a"]);
    expect(names(await call(threads, { url: "/x?view=inbox&tab=other" }))).toEqual(["t_b"]);
    expect((await call(threads, { url: "/x?view=inbox&tab=tab_gone" })).status).toBe(404);
    expect((await call(threads, { url: `/x?view=inbox&tab=${made.json.id}`, as: "other" })).status).toBe(404);
    for (const body of [{ name: "", search: { from: ["x"] } }, { name: "Empty", search: {} }, { name: "Customers", search: { from: ["x"] } }, { name: "Bad", search: { minMb: -3 } }, null]) expect((await call(addTab, { body })).status).toBe(400);
    const second = await call(addTab, { body: { name: "Second", search: { files: true } } });
    expect((await call(orderTabs, { method: "PUT", body: { ids: [second.json.id, made.json.id] } })).status).toBe(200);
    expect((await call(tabs)).json.tabs.map((tab: any) => tab.name)).toEqual(["Second", "Customers"]);
    expect((await call(orderTabs, { method: "PUT", body: { ids: [second.json.id] } })).status).toBe(409);
    expect((await call(orderTabs, { method: "PUT", body: { ids: [made.json.id, second.json.id] }, as: "other" })).status).toBe(409);
  });
  it("counts what is where for the sidebar and the tabs, in this mailbox only", async () => {
    await mail("d", { fromEmail: "sam@acme.test", labels: ["Receipts"] });
    const made = await call(addTab, { body: { name: "Customers", search: { from: ["acme.test"] } } });
    const { json } = await call(overview);
    expect(json).toMatchObject({ mailbox: ACCOUNT, all: 3, unread: 2, unreadByLabel: { Receipts: 1 }, tabs: { [made.json.id]: 2, other: 1 } });
    expect(json.labels).toContain("Receipts");
    expect((await call(overview, { as: "other" })).json).toMatchObject({ mailbox: OTHER, all: 1, tabs: {} });
    expect((await call(overview, NOBODY)).status).toBe(401);
  });
  it("keeps searches", async () => {
    expect((await call(addSearch, { body: { name: "Mine", search: { q: "plans" } } })).status).toBe(200);
    expect((await call(addSearch, { body: { name: "mine", search: { q: "other" } } })).status).toBe(400);
    expect((await call(searches)).json.searches).toMatchObject([{ name: "Mine", search: { q: "plans" } }]);
    expect((await call(searches, { as: "other" })).json.searches).toEqual([]);
  });
});

describe("all mailboxes", () => {
  it("gives a mailbox only to a person who may use it", async () => {
    await mail("a");
    await mail("theirs", {}, OTHER);
    expect(names(await call(allMailboxes, { url: `/x?box=${ACCOUNT}` }))).toEqual(["t_a"]);
    for (const box of [OTHER, "nothing", ""]) expect((await call(allMailboxes, { url: `/x?box=${box}` })).status).toBe(404);
    expect((await call(allMailboxes, { url: `/x?box=${ACCOUNT}`, ...NOBODY })).status).toBe(401);
    await db.query("insert into mailbox_members (mailbox_id, user_id, role) values ($1, 'user_web', 'member')", [OTHER]);
    expect(names(await call(allMailboxes, { url: `/x?box=${OTHER}` }))).toEqual(["t_theirs"]);
    await db.query("delete from mailbox_members where mailbox_id = $1 and user_id = 'user_web'", [OTHER]);
    expect((await call(allMailboxes, { url: `/x?box=${OTHER}` })).status).toBe(404);
  });
});

describe("snooze", () => {
  it("puts aside, moves and brings back through the worker", async () => {
    const result = await call(snooze, { body: { choice: "tomorrow", threads: [{ threadId: "t_a", subject: "About a" }] } });
    expect(result.json).toMatchObject({ ok: true, count: 1 });
    expect(await jobsOfType(db, "mailbox-ops")).toHaveLength(1);
    const [row] = await db.query("select id from mail_snoozes");
    expect((await call(moveSnooze, { method: "PUT", params: { id: row!.id }, body: { until: new Date(Date.now() - 1000).toISOString() } })).status).toBe(400);
    expect((await call(moveSnooze, { method: "PUT", params: { id: row!.id }, body: { choice: "week" } })).status).toBe(200);
    expect((await call(bringBack, { method: "DELETE", params: { id: row!.id } })).status).toBe(200);
    expect((await call(bringBack, { method: "DELETE", params: { id: row!.id } })).status).toBe(404);
  });
  it("refuses what cannot be done", async () => {
    for (const body of [null, { threads: [] }, { threads: [{ threadId: "t" }] }, { threads: [{ threadId: "t" }], until: "soon" }, { threads: [{ threadId: "t" }], until: "2020-01-01T00:00:00Z" }]) expect((await call(snooze, { body })).status).toBe(400);
    expect((await call(snooze, { body: { choice: "later", threads: [{ threadId: "t" }] }, ...NOBODY })).status).toBe(401);
  });
});

describe("writing", () => {
  it("adds signatures and names, only for allowed addresses, and drafts carry the name", async () => {
    expect((await call(addSignature, { body: { name: "Work", body: "Robin", forNew: true, forReplies: false } })).status).toBe(200);
    for (const body of [null, { name: "", body: "x", forNew: true, forReplies: true }]) expect((await call(addSignature, { body })).status).toBe(400);
    const identity = await call(addIdentity, { body: { email: OWNER, name: "Robin", isDefault: true } });
    expect(identity.status).toBe(200);
    expect((await call(addIdentity, { body: { email: "chief@elsewhere.test", name: "Chief", isDefault: false } })).status).toBe(400);
    const draft = { composerId: "composer-1234", revision: 1, to: ["dana@acme.test"], cc: [], subject: "x", body: "y" };
    expect((await call(saveDraft, { body: { ...draft, identityId: identity.json.id } })).status).toBe(200);
    const [batch] = await db.query("select draft_input from mailbox_batches where kind = 'save_draft'");
    expect(batch!.draft_input.from).toEqual({ email: OWNER, name: "Robin" });
    expect((await call(saveDraft, { body: { ...draft, composerId: "composer-5678", identityId: identity.json.id }, as: "other" })).status).toBe(400);
  });
  it("takes a file of a forwarded email along", async () => {
    await mail("a");
    await attachToSandboxMessage(db, ACCOUNT, "a", [{ id: "att_0", name: "plan.pdf", type: "application/pdf", content: Buffer.from("plan") }]);
    const body = { composerId: "composer-1234", messageId: "a", attachmentId: "att_0" };
    expect((await call(bringFile, { body })).json.upload).toMatchObject({ name: "plan.pdf", size: 4 });
    expect((await call(bringFile, { body: { ...body, attachmentId: "att_9" } })).status).toBe(404);
    expect((await call(bringFile, { body, as: "other" })).status).toBe(404);
    expect((await call(bringFile, { body: {} })).status).toBe(400);
  });
});

describe("absences, blocking and translation", () => {
  const absence = { name: "Holiday", firstDay: null, lastDay: null, body: "Back on Monday.", audience: "known", dailyCap: 20 };
  it("turns a vacation reply on, one at a time", async () => {
    const made = await call(addAbsence, { body: absence });
    expect(made.status).toBe(200);
    expect((await call(addAbsence, { body: absence })).status).toBe(400);
    for (const body of [null, { ...absence, body: "" }, { ...absence, dailyCap: 0 }, { ...absence, lastDay: "2020-01-01" }, { ...absence, firstDay: "soon" }]) expect((await call(addAbsence, { body })).status).toBe(400);
    expect((await call(changeAbsence, { method: "PUT", params: { id: made.json.id }, body: { ...absence, body: "Back on Tuesday." } })).status).toBe(200);
  });
  it("blocks an address but not one's own", async () => {
    expect((await call(block, { body: { email: "Loud@shop.test" } })).status).toBe(200);
    for (const email of [OWNER, "shop.test", ""]) expect((await call(block, { body: { email } })).status).toBe(400);
    expect(await db.query("select email, blocked, mail_account_id from senders")).toEqual([{ email: "loud@shop.test", blocked: true, mail_account_id: ACCOUNT }]);
  });
  it("asks the worker for a translation of an email of this mailbox, once", async () => {
    await mail("a");
    const body = { messageId: "a", language: "French" };
    expect((await call(translate, { body })).json.translation).toMatchObject({ status: "working", language: "French" });
    await call(translate, { body });
    expect(await jobsOfType(db, "mail-translate")).toHaveLength(1);
    expect((await call(translate, { body: { ...body, language: "Klingon" } })).status).toBe(400);
    expect((await call(translate, { body, as: "other" })).status).toBe(404);
  });
});

describe("sample data", () => {
  it("fills a sandbox mailbox, twice without a mess, and no other kind", async () => {
    expect((await call(fill)).status).toBe(200);
    expect((await call(fill)).status).toBe(200);
    expect(await listMailTabs(db, ACCOUNT)).toHaveLength(2);
    // Nothing that could send or run a rule: only snoozing's own jobs.
    expect((await db.query("select distinct type from jobs order by type")).map((job) => job.type)).toEqual(["mail-snooze-return", "mailbox-ops"]);
    await reset(db, "composio");
    expect((await call(fill)).status).toBe(403);
    expect((await call(fill, NOBODY)).status).toBe(401);
  });
});
