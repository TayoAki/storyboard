import { attachToSandboxMessage, driveIsLooking, listDriveFiles, listFolders, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as answerFile } from "@/app/api/drive/files/[id]/route";
import { DELETE as removeFolder } from "@/app/api/drive/folders/[id]/route";
import { POST as addFolder } from "@/app/api/drive/folders/route";
import { GET as readLook, POST as look } from "@/app/api/drive/look/route";
import { GET as facts, POST as save } from "@/app/api/drive/save/route";
import { POST as scan } from "@/app/api/drive/scan/route";
import { PUT as settings } from "@/app/api/drive/settings/route";
import { ACCOUNT, call, reset, setupDb } from "./helpers";

/** Choosing a drive and folders, and saving from an email, with the sample drive. */
let db: Db;
beforeAll(async () => void (db = await setupDb()));
beforeEach(async () => {
  await reset(db);
  await db.query("insert into sandbox_messages (id, mail_account_id, thread_id, kind, from_email, to_email, subject, body) values ('m1', $1, 't1', 'inbound', 'ana@shop.test', 'me@mycompany.test', 'Order 118', 'See attached')", [ACCOUNT]);
  await attachToSandboxMessage(db, ACCOUNT, "m1", [{ id: "f1", name: "invoice.pdf", type: "application/pdf", content: Buffer.from("pdf") }]);
});
afterAll(() => db.close());
const put = (body: object) => call(settings, { method: "PUT", body });

describe("saving from an email", () => {
  it("takes the file's facts from the mailbox, and only a folder on the list", async () => {
    expect((await call(addFolder, { body: { path: "Invoices" } })).status).toBe(400); // no drive yet
    expect((await put({ drive: "sample" })).status).toBe(200);
    expect((await call(addFolder, { body: { path: " Finance / Invoices ", about: "Bills" } })).status).toBe(200);
    const [folder] = await listFolders(db, ACCOUNT);
    expect(folder).toMatchObject({ path: "Finance/Invoices", about: "Bills" });
    expect((await call(save, { body: { messageId: "m1", fileId: "nope", folderId: folder!.id } })).status).toBe(404);
    expect((await call(save, { body: { messageId: "m1", fileId: "f1", folderId: "nope" } })).status).toBe(400);
    expect((await call(save, { body: { messageId: "m1", fileId: "f1", folderId: folder!.id, name: "other.pdf" } })).status).toBe(400);
    expect((await call(save, { body: { messageId: "m1", fileId: "f1", folderId: folder!.id } })).status).toBe(200);
    expect((await listDriveFiles(db, ACCOUNT))[0]).toMatchObject({ name: "invoice.pdf", subject: "Order 118", state: "saving", source: "user" });
    expect((await call(facts, { method: "GET", url: "/api/drive/save?message=m1" })).json).toMatchObject({ drive: "Sample drive", folders: [{ path: "Finance/Invoices" }], files: [{ fileId: "f1", state: "saving" }] });
    expect((await call(removeFolder, { method: "DELETE", params: { id: folder!.id } })).status).toBe(200);
  });
  it("switches on only with folders, and keeps others out", async () => {
    await put({ drive: "sample" });
    expect((await put({ auto: true })).json.error).toBe("Add a folder first.");
    expect((await put({ drive: "tcn_of_somebody" })).status).toBe(404);
    expect((await call(scan, { body: {} })).status).toBe(400);
    await call(addFolder, { body: { path: "Invoices" } });
    expect(await driveIsLooking(db, ACCOUNT)).toBe(false);
    expect((await call(scan, { body: {} })).status).toBe(200);
    expect(await driveIsLooking(db, ACCOUNT)).toBe(true);
    const asked = await call(look, { body: { parent: null } });
    expect((await call(readLook, { method: "GET", url: `/api/drive/look?id=${asked.json.id}` })).json).toEqual({ folders: null, error: null });
    expect((await call(answerFile, { params: { id: "x" }, body: { do: "skip" } })).status).toBe(404);
  });
});
