import { attachToSandboxMessage, createSandboxStore, saveUpload, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as attachment from "@/app/api/mail/attachments/[messageId]/[attachmentId]/route";
import * as draftFiles from "@/app/api/mail/draft-files/[draftId]/route";
import * as uploads from "@/app/api/mail/uploads/route";
import * as thread from "@/app/api/mail/threads/[id]/route";
import * as ingest from "@/app/api/ingest/sandbox/route";
import * as files from "@/app/api/files/route";
import * as file from "@/app/api/files/[id]/route";
import * as fileRules from "@/app/api/files/[id]/rules/route";
import * as download from "@/app/api/files/[id]/download/route";
import { attachmentHeader, readBody } from "@/lib/files";
import { ACCOUNT, OWNER, addRule, call, jobsOfType, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => void (db = await setupDb()));
beforeEach(() => reset(db));
afterAll(() => db.close());

const upload = (name: string, body = "hello", composerId = "composer-one", headers: Record<string, string> = { "content-type": "application/pdf" }) =>
  call(uploads.POST, { url: `/api/mail/uploads?composerId=${composerId}&name=${encodeURIComponent(name)}`, raw: body, headers });
async function put(id: string, kind: "inbound" | "draft", names: string[] = []) {
  await createSandboxStore(db, ACCOUNT).insert({
    id, threadId: `t_${id}`, kind, fromName: null, fromEmail: kind === "draft" ? OWNER : "a@b.test", toEmail: "dana@acme.test", subject: "S", body: "B", labels: [], archived: false, isRead: true, starred: false, authPass: true, createdAt: new Date(),
  });
  await attachToSandboxMessage(db, ACCOUNT, id, names.map((name, i) => ({ id: `f${i}`, name, type: "text/html", content: Buffer.from("<script>alert(1)</script>") })));
}

describe("downloading an attachment", () => {
  it.each([
    ["page.html"],
    ['a"; filename="x.exe'],
    ["a\r\nX-Injected: 1\r\n\r\n<script>"],
    ["../../../etc/passwd"],
    ["invoice\u202efdp.exe"],
    ["日本語 größe.pdf"],
    ["%0d%0aX: 1.txt"],
    ["a;b='c'*.txt"],
  ])("a file called %j is only ever a download", async (name) => {
    await put("m1", "inbound", [name]);
    const result = await call(attachment.GET, { params: { messageId: "m1", attachmentId: "f0" } });
    expect(result.status).toBe(200);
    expect(result.headers.get("content-type")).toBe("application/octet-stream");
    expect(result.headers.get("x-content-type-options")).toBe("nosniff");
    expect(result.headers.get("content-security-policy")).toContain("sandbox");
    expect(result.headers.get("cache-control")).toContain("no-store");
    expect(result.headers.get("x-injected")).toBeNull();
    const header = result.headers.get("content-disposition")!;
    // One quoted ASCII name and one percent-encoded name, and nothing else.
    expect(header).toMatch(/^attachment; filename="[\x20-\x21\x23-\x5b\x5d-\x7e]+"; filename\*=UTF-8''[A-Za-z0-9%._~!$&+#^`|-]+$/);
    expect(header).not.toMatch(/\.\.\/|[\r\n\u202e]/);
  });
  it("the real name survives where it is safe", () => expect(decodeURIComponent(attachmentHeader("Größe 1.pdf").split("''")[1]!)).toBe("Größe 1.pdf"));

  it("refuses what does not exist and what is too large, and shows files on the conversation without content", async () => {
    await put("m1", "inbound", ["a.txt"]);
    for (const params of [{ messageId: "m1", attachmentId: "nope" }, { messageId: "nope", attachmentId: "f0" }, { messageId: "x".repeat(400), attachmentId: "f0" }]) expect((await call(attachment.GET, { params })).status).toBe(404);
    const shown = await call(thread.GET, { params: { id: "t_m1" } });
    expect(shown.json.thread.messages[0].attachments).toEqual([{ id: "f0", name: "a.txt", type: "text/html", size: 25 }]);
    expect(shown.text).not.toContain(Buffer.from("<script>").toString("base64").slice(0, 8));
    await db.query("update sandbox_messages set headers = jsonb_build_object('X-Sandbox-Attachments', '[{\"id\":\"f0\",\"name\":\"a.txt\",\"type\":\"\",\"size\":30000000}]') where id = 'm1'");
    expect((await call(attachment.GET, { params: { messageId: "m1", attachmentId: "f0" } })).status).toBe(413);
  });
});

describe("looking at an attachment", () => {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("rest")]);
  const look = async (name: string, content: Buffer, type = "application/octet-stream") => {
    await put("v1", "inbound");
    await attachToSandboxMessage(db, ACCOUNT, "v1", [{ id: "f0", name, type, content }]);
    return call(attachment.GET, { url: "/api/mail/attachments/v1/f0?view=1", params: { messageId: "v1", attachmentId: "f0" } });
  };
  it.each([
    ["a.png", PNG, "image/png"], ["really-a-picture.html", PNG, "image/png"], ["a.pdf", Buffer.from("%PDF-1.4 x"), "application/pdf"],
    ["notes.txt", Buffer.from("<script>alert(1)</script>"), "text/plain; charset=utf-8"], ["a.csv", Buffer.from("a,b"), "text/plain; charset=utf-8"],
  ])("shows %s as what it holds", async (name, content, type) => {
    const result = await look(name, content, "text/html");
    expect([result.status, result.headers.get("content-type")]).toEqual([200, type]);
    expect(result.headers.get("x-content-type-options")).toBe("nosniff");
    expect(result.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
    if (type !== "application/pdf") expect(result.headers.get("content-security-policy")).toContain("sandbox");
    expect(result.headers.get("content-disposition")).toMatch(/^inline; /);
  });
  it.each([
    ["page.html", "<script>alert(1)</script>"], ["drawing.svg", "<svg onload='alert(1)'/>"], ["fake.png", "<svg onload='alert(1)'/>"], ["fake.pdf", "<html>"], ["a.docx", "PK"], ["binary.txt", "a\u0000b"],
  ])("never shows %s", async (name, content) => {
    const result = await look(name, Buffer.from(content), "image/png");
    expect(result.status).toBe(415);
    expect(result.json.error).toMatch(/Download it/);
  });
  it("cuts a very long text, and says so", async () => {
    const result = await look("log.txt", Buffer.alloc(400_000, "x"));
    expect([result.text.length, result.headers.get("x-cut")]).toEqual([300_000, "1"]);
  });
});

describe("uploading for an email", () => {
  it("keeps a clean name and refuses programs, empty files, a missing editor and too much", async () => {
    expect((await upload("../a\u202eb.pdf")).json).toMatchObject({ ok: true, upload: { name: "ab.pdf", type: "application/pdf", size: 5 } });
    expect((await upload("run.exe")).status).toBe(400);
    expect((await upload("a.pdf", "")).status).toBe(400);
    expect((await upload("a.pdf", "x", "")).status).toBe(400);
    expect((await upload("a.pdf", "x".repeat(8 * 1024 * 1024 + 1))).status).toBe(413);
    expect((await call(uploads.POST, { as: "nobody", raw: "x", url: "/api/mail/uploads" })).status).toBe(401);
  });
  it("stops reading at the limit when the size was not declared, or was a lie", async () => {
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({ pull(controller) { sent += 1000; controller.enqueue(new Uint8Array(1000)); } });
    expect(await readBody(new Request("http://x.test", { method: "POST", body: endless, duplex: "half" } as RequestInit), 5000)).toBeNull();
    expect(sent).toBeLessThan(20_000);
  });

  it("puts them on a draft through the worker, and only files that are there", async () => {
    await put("d1", "draft", ["old.txt"]);
    const { json } = await upload("new.pdf");
    expect((await call(draftFiles.GET, { params: { draftId: "d1" } })).json).toEqual({ files: [{ id: "f0", name: "old.txt", type: "text/html", size: 25 }] });
    expect((await call(draftFiles.PUT, { method: "PUT", params: { draftId: "d1" }, body: { keep: ["ghost"] } })).json).toMatchObject({ code: "changed" });
    expect((await call(draftFiles.PUT, { method: "PUT", params: { draftId: "d1" }, body: { keep: [], uploadIds: ["ghost"] } })).status).toBe(400);
    expect((await call(draftFiles.PUT, { method: "PUT", params: { draftId: "d1" }, body: "x" })).status).toBe(400);
    expect((await call(draftFiles.PUT, { method: "PUT", params: { draftId: "gone" }, body: { keep: [] } })).status).toBe(404);
    const done = await call(draftFiles.PUT, { method: "PUT", params: { draftId: "d1" }, body: { keep: ["f0"], uploadIds: [json.upload.id] } });
    expect(done.json).toMatchObject({ ok: true, batchId: expect.any(String) });
    expect(await jobsOfType(db, "draft-files")).toHaveLength(1);
    expect((await call(draftFiles.PUT, { method: "PUT", params: { draftId: "d1" }, body: { keep: [] } })).json).toMatchObject({ code: "busy" });
  });
  it("one person's upload cannot go on another's draft", async () => {
    await put("d1", "draft");
    const theirs = await saveUpload(db, { accountId: "acct_other", composerId: "composer-two", name: "theirs.pdf", type: "", content: Buffer.from("x") });
    const result = await call(draftFiles.PUT, { method: "PUT", params: { draftId: "d1" }, body: { keep: [], uploadIds: [theirs.ok ? theirs.upload.id : ""] } });
    expect(result.status).toBe(400);
  });
});

describe("the file library", () => {
  const add = (name: string, body = "content") => call(files.POST, { url: `/api/files?name=${encodeURIComponent(name)}`, raw: body, headers: { "content-type": "application/pdf" } });
  it("adds, renames (keeping what kind of file it is), downloads and deletes", async () => {
    const { json } = await add("prices.pdf");
    const params = { id: json.id };
    expect((await call(file.PATCH, { method: "PATCH", params, body: { name: "Prices 2027", note: "For quotes" } })).status).toBe(200);
    expect((await db.query("select name, note from library_files"))[0]).toEqual({ name: "Prices 2027.pdf", note: "For quotes" });
    expect((await call(file.PATCH, { method: "PATCH", params, body: { name: " " } })).status).toBe(400);
    expect((await call(file.PATCH, { method: "PATCH", params, body: { note: "x".repeat(301) } })).status).toBe(400);
    const got = await call(download.GET, { params });
    expect([got.text, got.headers.get("content-type"), got.headers.get("content-disposition")]).toEqual(["content", "application/octet-stream", expect.stringMatching(/^attachment; filename="Prices 2027\.pdf"/)]);
    expect((await call(file.DELETE, { method: "DELETE", params })).status).toBe(200);
    expect((await call(file.DELETE, { method: "DELETE", params })).status).toBe(404);
    expect((await add("x.scr")).status).toBe(400);
    expect((await add("big.pdf", "x".repeat(5 * 1024 * 1024 + 1))).status).toBe(413);
  });
  it("is given only to this mailbox's own rules that draft a reply", async () => {
    const { json } = await add("prices.pdf");
    const choose = (...ruleIds: string[]) => call(fileRules.PUT, { method: "PUT", params: { id: json.id }, body: { ruleIds } });
    const drafts = await addRule(db, ACCOUNT, "Quotes", { actions: [{ type: "draft_reply" }] });
    const theirs = await addRule(db, "acct_other", "Theirs", { actions: [{ type: "draft_reply" }] });
    expect((await choose(await addRule(db, ACCOUNT, "Archive only"))).status).toBe(400);
    expect((await choose(theirs)).status).toBe(400);
    expect((await choose(drafts)).status).toBe(200);
    expect(await db.query("select rule_id from rule_files")).toEqual([{ rule_id: drafts }]);
    expect((await choose()).status).toBe(200);
    expect(await db.query("select 1 from rule_files")).toEqual([]);
  });
});

it("a test email can bring small files, and nothing else", async () => {
  const email = { from: "a@b.test", subject: "S", body: "B" };
  const given = (attachments: unknown) => call(ingest.POST, { body: { ...email, attachments } });
  const ok = await given([{ name: "../x\u0000.pdf", type: "application/pdf", contentBase64: Buffer.from("hello").toString("base64") }]);
  expect(ok.status).toBe(200);
  expect(await db.query("select name, size from sandbox_attachments")).toEqual([{ name: "x.pdf", size: 5 }]);
  for (const bad of [[{ name: "x", contentBase64: "<not base64>" }], [{ name: "x", contentBase64: "A".repeat(1_400_004) }], Array.from({ length: 6 }, () => ({ name: "x", contentBase64: "aGk=" }))]) expect((await given(bad)).status).toBe(400);
});
