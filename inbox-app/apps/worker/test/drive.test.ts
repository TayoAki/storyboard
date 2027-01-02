import { randomBytes } from "node:crypto";
import {
  addFolder, answerDriveFile, attachToSandboxMessage, DRIVE_JOBS, finishApp, getDriveSettings, getLook, listConnections, listDriveFiles, listDriveQuestions, listFolders, removeConnection, removeFolder, requestDriveScan, requestLook, saveCatalogue,
  saveDriveSettings, saveToDrive, startApp, type Db,
} from "@app/db";
import { runUntilEmpty } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fakeComposio, type FakeComposio } from "../../../packages/db/test/fake-composio";
import { setFolderModel, type FolderModel } from "../src/features/drive";
import { ACCOUNT, deliver, engineFor, handlersFor, reset, setupDb } from "./harness";

process.env.APP_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

/** Attachments on their way to a Google Drive or OneDrive that stands in. */
let db: Db;
let composio: FakeComposio;
let asked: Parameters<FolderModel>[0][];
/** The stand-in drive: folders by id, files by id. */
let held: { folders: Map<string, { id: string; name: string; parent: string }>; files: Map<string, { id: string; name: string; folder: string; trashed?: boolean }> };
beforeAll(async () => void (db = await setupDb()));
beforeEach(async () => {
  await reset(db);
  await db.query("delete from app_catalog; delete from app_auth_configs; delete from app_connect_attempts");
  composio = fakeComposio();
  await saveCatalogue(db, await composio.client.catalogue());
  asked = [];
  held = { folders: new Map(), files: new Map() };
  composio.world.run = drive;
  setFolderModel(model({}));
});
afterAll(async () => { setFolderModel(null); await db.close(); });

let made = 0;
function drive(name: string, { arguments: args }: any): { status: number; json: any } {
  const ok = (data: object) => ({ status: 200, json: { successful: true, data } });
  const gone = { status: 200, json: { successful: false, error: "Not found" } };
  const folder = (parent: string, title: string) => { const entry = { id: `d${++made}`, name: title, parent }; held.folders.set(entry.id, entry); return entry; };
  const file = (title: string, where: string) => { const entry = { id: `file${++made}`, name: title, folder: where }; held.files.set(entry.id, entry); return entry; };
  const find = (parent: string, title?: string) => [...held.folders.values()].filter((entry) => entry.parent === parent && (!title || entry.name === title));
  switch (name) {
    case "GOOGLEDRIVE_FIND_FOLDER": return ok({ files: find(args.parent_folder_id, args.name_exact) });
    case "GOOGLEDRIVE_CREATE_FOLDER": return ok(folder(args.parent_id ?? "root", args.name));
    case "GOOGLEDRIVE_UPLOAD_FILE": case "GOOGLEDRIVE_RESUMABLE_UPLOAD": {
      const where = held.folders.has(args.folder_to_upload_to) ? args.folder_to_upload_to : "root";
      const entry = file(args.file_to_upload.name, where);
      return ok({ id: entry.id, name: entry.name, parents: [where], webViewLink: `https://drive.google.com/${entry.id}` });
    }
    case "GOOGLEDRIVE_MOVE_FILE": held.files.get(args.file_id)!.folder = args.add_parents; return ok({});
    case "GOOGLEDRIVE_TRASH_FILE": held.files.get(args.file_id)!.trashed = true; return ok({});
    case "ONE_DRIVE_ONEDRIVE_FIND_FOLDER": return ok({ value: find(args.folder, args.name) });
    case "ONE_DRIVE_ONEDRIVE_CREATE_FOLDER": return ok(folder(args.parent_folder, args.name));
    case "ONE_DRIVE_ONEDRIVE_UPLOAD_FILE": { const entry = file(args.file.name, args.folder); return ok({ id: entry.id, name: entry.name, webUrl: "https://onedrive.live.com/x" }); }
    case "ONE_DRIVE_MOVE_ITEM": held.files.get(args.itemId)!.folder = args.parentReference.id; return ok({});
    case "ONE_DRIVE_DELETE_ITEM": held.files.get(args.item_id)!.trashed = true; return ok({});
  }
  return gone;
}
/** Answers by file name: [folder or null, confidence]. */
const model = (map: Record<string, [string | null, number]>): FolderModel => async (input) => {
  asked.push(input);
  return { usage: { model: "stub", tokensIn: 1, tokensOut: 1 }, answers: input.files.map((file) => { const [path, confidence] = map[file.name] ?? [null, 0]; return { id: file.id, folderId: input.folders.find((folder) => folder.path === path)?.id ?? null, confidence, reason: "stub" }; }) };
};
const planner = { classify: async () => ({ ruleId: null, confidence: 1, reason: "none" }) } as never;
const work = async () => {
  for (let round = 0; round < 4; round++) {
    await db.query("update jobs set run_at = now() where type = any($1) and status = 'queued'", [Object.values(DRIVE_JOBS)]);
    await runUntilEmpty(db, handlersFor({ ...engineFor(db, planner), apps: composio.client }), { backoffSeconds: 0 });
    await db.query("delete from jobs where type = $1 and status = 'done'", [DRIVE_JOBS.look]);
  }
};
async function connect(slug: string): Promise<string> {
  const userId = (await db.query("select user_id from mail_accounts where id = $1", [ACCOUNT]))[0]!.user_id;
  const started = await startApp(db, composio.client, { accountId: ACCOUNT, userId, slug, origin: "https://app.test" });
  if (!started.ok) throw new Error(started.error);
  composio.activate(started.url!.split("/").at(-1)!);
  await finishApp(db, composio.client, { attemptId: (await db.query("select id from app_connect_attempts order by created_at desc limit 1"))[0]!.id, userId });
  const { id } = (await listConnections(db, ACCOUNT)).find((entry) => entry.app === slug)!;
  expect(await saveDriveSettings(db, ACCOUNT, { drive: id })).toEqual({ ok: true });
  return id;
}
const folder = async (path: string) => { const added = await addFolder(db, ACCOUNT, { path }); if (!added.ok) throw new Error(added.error); return added.id; };
let mails = 0;
/** An email with files, delivered the way the sandbox does: the files are there when it is read. */
async function mail(subject: string, files: string[], size = 50): Promise<string> {
  const id = `m${++mails}`;
  await deliver(db, { id, from: "ann@x.test", subject, body: "See attached" });
  await attachToSandboxMessage(db, ACCOUNT, id, files.map((name) => ({ id: `f_${name}`, name, type: "application/pdf", content: Buffer.alloc(size, "x") })));
  return id;
}
const states = async () => Object.fromEntries((await db.query("select name, state from drive_files")).map((row) => [row.name, row.state]));
const inDrive = () => [...held.files.values()].filter((file) => !file.trashed).map((file) => `${held.folders.get(file.folder)?.name ?? file.folder}/${file.name}`).sort();
const called = (action: string) => composio.seen.filter((entry) => entry.path.endsWith(action)).length;

describe("saving the attachments of new mail", () => {
  it("does nothing until it is switched on, and only to folders on the list", async () => {
    expect(await saveDriveSettings(db, ACCOUNT, { auto: true })).toMatchObject({ ok: false });
    await connect("googledrive");
    expect(await saveDriveSettings(db, ACCOUNT, { auto: true })).toEqual({ ok: false, error: "Add a folder first." });
    await folder("Finance/Invoices");
    await mail("Before", ["early.pdf"]);
    await work();
    expect(await states()).toEqual({});

    await saveDriveSettings(db, ACCOUNT, { auto: true, instructions: "Invoices go to Invoices" });
    setFolderModel(model({ "sure.pdf": ["Finance/Invoices", 0.95], "maybe.pdf": ["Finance/Invoices", 0.55], "flyer.pdf": [null, 0] }));
    await mail("Papers", ["sure.pdf", "maybe.pdf", "flyer.pdf", "invite.ics"]);
    await work();
    expect(await states()).toEqual({ "sure.pdf": "saved", "maybe.pdf": "asking", "flyer.pdf": "skipped" });
    expect(inDrive()).toEqual(["Invoices/sure.pdf"]);
    expect([...held.folders.values()].map((entry) => entry.name)).toEqual(["Finance", "Invoices"]); // made once, one in the other
    expect(asked[0]).toMatchObject({ instructions: "Invoices go to Invoices", files: [{ subject: "Papers", text: "See attached" }, {}, {}] });
    const [saved] = (await listDriveFiles(db, ACCOUNT)).filter((file) => file.state === "saved");
    expect(saved).toMatchObject({ folder: "Finance/Invoices", url: expect.stringContaining("drive.google.com") });
    expect(composio.world.stored[0]).toBe("x".repeat(50));
  });

  it("asks about everything when told to, and learns from the answers", async () => {
    await connect("one_drive");
    const [invoices, contracts] = [await folder("Invoices"), await folder("Contracts")];
    await saveDriveSettings(db, ACCOUNT, { auto: true, ask: true });
    setFolderModel(model({ "a.pdf": ["Invoices", 1], "b.pdf": ["Invoices", 1] }));
    await mail("One", ["a.pdf", "b.pdf"]);
    await work();
    const [a, b] = (await listDriveQuestions(db, ACCOUNT)).sort((x, y) => x.name.localeCompare(y.name));
    expect(called("ONE_DRIVE_ONEDRIVE_UPLOAD_FILE")).toBe(0);
    expect(await answerDriveFile(db, ACCOUNT, a!.id, { do: "save", folderId: contracts })).toMatchObject({ ok: true, folder: "Contracts" });
    expect(await answerDriveFile(db, ACCOUNT, b!.id, { do: "skip" })).toEqual({ ok: true });
    expect(await answerDriveFile(db, ACCOUNT, b!.id, { do: "skip" })).toMatchObject({ ok: false });
    await work();
    expect(inDrive()).toEqual(["Contracts/a.pdf"]);
    await mail("Two", ["c.pdf"]);
    await work();
    const said = asked.at(-1)!.folders;
    expect(said.find((entry) => entry.id === contracts)!.yes).toEqual(["a.pdf | ann@x.test | One"]);
    expect(said.find((entry) => entry.id === invoices)!.no.sort()).toEqual(["a.pdf | ann@x.test | One", "b.pdf | ann@x.test | One"]);
  });

  it("moves a file and takes it out again, to the trash", async () => {
    await connect("googledrive");
    const [one, two] = [await folder("One"), await folder("Two")];
    const message = await mail("Hand", ["a.pdf"]);
    await work();
    const found = { threadId: "t", messageId: message, fileId: "f_a.pdf", name: "a.pdf", type: "application/pdf", size: 50, from: "Ann", subject: "Hand", receivedAt: new Date() };
    expect(await saveToDrive(db, ACCOUNT, found, one)).toMatchObject({ ok: true, folder: "One" });
    await work();
    expect(await saveToDrive(db, ACCOUNT, found, two)).toEqual({ ok: false, error: "It is saved already, in “One”." });
    const [file] = await listDriveFiles(db, ACCOUNT);
    await answerDriveFile(db, ACCOUNT, file!.id, { do: "move", folderId: two });
    await work();
    expect(inDrive()).toEqual(["Two/a.pdf"]);
    expect((await listDriveFiles(db, ACCOUNT))[0]).toMatchObject({ state: "saved", folder: "Two" });
    await answerDriveFile(db, ACCOUNT, file!.id, { do: "remove" });
    await work();
    expect(inDrive()).toEqual([]);
    expect((await listDriveFiles(db, ACCOUNT))[0]).toMatchObject({ state: "removed" });
    expect(await saveToDrive(db, ACCOUNT, found, two)).toMatchObject({ ok: true });
    await work();
    expect(inDrive()).toEqual(["Two/a.pdf"]);
  });

  it("says where a file still is when it could not be moved", async () => {
    await connect("googledrive");
    const [one, two] = [await folder("One"), await folder("Two")];
    const message = await mail("Hand", ["a.pdf"]);
    await saveToDrive(db, ACCOUNT, { threadId: "t", messageId: message, fileId: "f_a.pdf", name: "a.pdf", type: "application/pdf", size: 50, from: "Ann", subject: "Hand", receivedAt: new Date() }, one);
    await work();
    composio.world.run = (name, body) => (name.endsWith("MOVE_FILE") ? { status: 200, json: { successful: false, error: "No permission" } } : drive(name, body));
    const [file] = await listDriveFiles(db, ACCOUNT);
    await answerDriveFile(db, ACCOUNT, file!.id, { do: "move", folderId: two });
    await work();
    expect((await listDriveFiles(db, ACCOUNT))[0]).toMatchObject({ state: "saved", folder: "One", folderId: one, error: "No permission" });
  });
});

describe("when something goes wrong", () => {
  const ready = async () => { await connect("googledrive"); const id = await folder("Invoices"); await saveDriveSettings(db, ACCOUNT, { auto: true }); setFolderModel(model({ "a.pdf": ["Invoices", 1] })); return id; };
  it("never hands a file over twice after an unclear answer", async () => {
    await ready();
    composio.world.run = (name, body) => (name.endsWith("UPLOAD_FILE") ? { status: 504, json: null } : drive(name, body));
    await mail("One", ["a.pdf"]);
    await work();
    expect(called("GOOGLEDRIVE_UPLOAD_FILE")).toBe(1);
    expect((await listDriveFiles(db, ACCOUNT))[0]).toMatchObject({ state: "failed", error: "No clear answer came back. Look in your drive before you try again." });
  });
  it("makes the folder again when it was deleted, and leaves nothing at the top of the drive", async () => {
    await ready();
    await mail("One", ["a.pdf"]);
    await work();
    held.folders.clear();
    await mail("Two", ["a.pdf"]);
    await work();
    expect(inDrive().filter((name) => name.startsWith("root"))).toEqual([]);
    expect(inDrive()).toContain("Invoices/a.pdf");
  });
  it("sends a large file in pieces", async () => {
    await ready();
    await mail("Big", ["a.pdf"], 6 * 1024 * 1024);
    await work();
    expect([called("GOOGLEDRIVE_RESUMABLE_UPLOAD"), called("GOOGLEDRIVE_UPLOAD_FILE")]).toEqual([1, 0]);
  });
  it("asks the person when no AI is there", async () => {
    await ready();
    setFolderModel(null);
    delete process.env.LLM_API_KEY;
    await mail("One", ["a.pdf"]);
    await work();
    expect(await listDriveQuestions(db, ACCOUNT)).toHaveLength(1);
    expect((await getDriveSettings(db, ACCOUNT)).problem).toContain("No AI key");
  });
  it("stops with the connection, and keeps what was written down", async () => {
    await ready();
    await mail("One", ["a.pdf"]);
    await work();
    await removeConnection(db, ACCOUNT, (await listConnections(db, ACCOUNT))[0]!.id);
    expect(await getDriveSettings(db, ACCOUNT)).toMatchObject({ drive: null });
    await mail("Two", ["b.pdf"]);
    await work();
    const files = await listDriveFiles(db, ACCOUNT);
    expect(files).toHaveLength(1);
    expect(await answerDriveFile(db, ACCOUNT, files[0]!.id, { do: "remove" })).toMatchObject({ ok: false });
  });
});

describe("setting it up", () => {
  it("looks into the drive, and tries recent mail without saving anything", async () => {
    held.folders.set("h1", { id: "h1", name: "House", parent: "root" });
    await connect("googledrive");
    const look = await requestLook(db, ACCOUNT, null);
    if (!look.ok) throw new Error(look.error);
    await work();
    expect(await getLook(db, ACCOUNT, look.id)).toMatchObject({ folders: [{ id: "h1", name: "House" }], error: null });
    expect(await getLook(db, "other", look.id)).toBeNull();
    const added = await addFolder(db, ACCOUNT, { path: "House", remoteId: "h1" });
    expect(await addFolder(db, ACCOUNT, { path: "house" })).toMatchObject({ ok: false });
    setFolderModel(model({ "a.pdf": ["House", 1] }));
    await mail("One", ["a.pdf", "b.pdf"]);
    await work();
    expect(await requestDriveScan(db, ACCOUNT)).toEqual({ ok: true });
    await work();
    expect(await states()).toEqual({ "a.pdf": "asking", "b.pdf": "asking" });
    expect(inDrive()).toEqual([]);
    // The folder goes: the question stays, without it.
    await removeFolder(db, ACCOUNT, added.ok ? added.id : "");
    expect((await listDriveQuestions(db, ACCOUNT)).every((file) => file.folderId === null)).toBe(true);
    expect(await listFolders(db, ACCOUNT)).toEqual([]);
  });
});
