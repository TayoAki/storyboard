import { attachToSandboxMessage, createSandboxStore, getProjectSettings, listLibraryFiles, listTaskProjects, saveTaskProject, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as overview } from "@/app/api/mail/overview/route";
import { PUT as pin } from "@/app/api/projects/[id]/pin/route";
import { POST as keep } from "@/app/api/projects/files/keep/route";
import { PATCH as rename } from "@/app/api/projects/files/route";
import { PUT as order } from "@/app/api/projects/order/route";
import { POST as scan } from "@/app/api/projects/scan/route";
import { PUT as settings } from "@/app/api/projects/settings/route";
import { POST as accept } from "@/app/api/projects/setup/accept/route";
import { GET as setup, POST as start } from "@/app/api/projects/setup/route";
import { GET as where, PUT as file } from "@/app/api/projects/threads/route";
import { navBadges } from "@/lib/nav-badges";
import { ACCOUNT, call, OTHER, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const project = async (name: string, account = ACCOUNT) => { const made = await saveTaskProject(db, account, { name, notes: "", color: 1, dueDay: null }); if (!made.ok) throw new Error(made.error); return made.id; };
const email = async (id = "m1", account = ACCOUNT) => {
  await createSandboxStore(db, account).insert({ id, threadId: `t_${id}`, kind: "inbound", fromName: "Dana", fromEmail: "dana@acme.test", toEmail: "me@mycompany.test", subject: "The floor", body: "Hello", labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date("2027-01-05T10:00:00Z") });
  await attachToSandboxMessage(db, account, id, [{ id: "f1", name: "INV-1.pdf", type: "application/pdf", content: Buffer.from("pdf") }]);
  return `t_${id}`;
};
const put = (threadId: string, projectId: string | null, more: object = {}, as: "web" | "other" = "web") => call(file, { method: "PUT", body: { threadId, projectId, ...more }, as });
const state = async (thread: string) => (await call(where, { url: `/api/projects/threads?thread=${thread}` })).json;

describe("a conversation and its project", () => {
  it("is put in one, moved, taken out and taken back", async () => {
    const [shop, fair, thread] = [await project("Shop"), await project("Fair"), await email()];
    expect(await state(thread)).toMatchObject({ filing: null, projects: [{ name: "Shop" }, { name: "Fair" }] });
    expect((await put(thread, shop)).status).toBe(200);
    expect((await state(thread)).filing).toMatchObject({ projectId: shop, projectName: "Shop", state: "filed", source: "user" });
    await put(thread, fair);
    await put(thread, null);
    expect((await state(thread)).filing).toMatchObject({ projectId: null, state: "none" });
    await put(thread, null, { forget: true });
    expect((await state(thread)).filing).toBeNull();
  });
  it("stays inside the mailbox", async () => {
    const [shop, theirs, thread] = [await project("Shop"), await project("Theirs", OTHER), await email()];
    expect((await put(thread, theirs)).status).toBe(404);
    expect((await put(await email("m9", OTHER), shop)).status).toBe(404);
    await put(thread, shop);
    expect((await put(thread, null, { forget: true }, "other")).status).toBe(200);
    expect((await state(thread)).filing).toMatchObject({ projectId: shop });
    expect((await call(where, { url: "/api/projects/threads" })).status).toBe(400);
  });
});

describe("the list of projects", () => {
  it("keeps the order, and five pins at most", async () => {
    const ids: string[] = [];
    for (const name of ["A", "B", "C", "D", "E", "F"]) ids.push(await project(name));
    const turned = [...ids].reverse();
    expect((await call(order, { method: "PUT", body: { ids: turned } })).status).toBe(200);
    expect((await listTaskProjects(db, ACCOUNT, "2027-01-01")).map((entry) => entry.id)).toEqual(turned);
    expect((await call(order, { method: "PUT", body: { ids: ids.slice(1) } })).status).toBe(409);
    for (const id of ids.slice(0, 5)) expect((await call(pin, { method: "PUT", params: { id }, body: { pinned: true } })).status).toBe(200);
    expect((await call(pin, { method: "PUT", params: { id: ids[5]! }, body: { pinned: true } })).json.error).toContain("up to 5");
    await put(await email(), ids[4]!);
    expect((await call(overview)).json.projects.map((entry: { name: string; unread: number }) => [entry.name, entry.unread])).toEqual([["E", 1], ["D", 0], ["C", 0], ["B", 0], ["A", 0]]);
  });
  it("counts the questions of the AI beside the screen", async () => {
    const shop = await project("Shop");
    await db.query("insert into project_threads (mail_account_id, thread_id, project_id, state, source) values ($1, 't1', $2, 'asking', 'ai')", [ACCOUNT, shop]);
    expect((await navBadges(ACCOUNT, db)).projects).toMatchObject({ count: 1 });
  });
});

describe("settings, files and the first list", () => {
  it("saves the switch and the naming, one at a time", async () => {
    await call(settings, { method: "PUT", body: { auto: true } });
    await call(settings, { method: "PUT", body: { naming: "day" } });
    expect(await getProjectSettings(db, ACCOUNT)).toEqual({ auto: true, naming: "day" });
    expect((await call(settings, { method: "PUT", body: { naming: "emoji" } })).status).toBe(400);
  });
  it("renames a file and copies it to Files under that name", async () => {
    const shop = await project("Shop");
    await put(await email(), shop);
    const body = { projectId: shop, messageId: "m1", fileId: "f1" };
    expect((await call(keep, { body })).status).toBe(200);
    await call(rename, { method: "PATCH", body: { messageId: "m1", fileId: "f1", name: "Floor bill" } });
    expect((await call(keep, { body })).status).toBe(200);
    expect((await listLibraryFiles(db, ACCOUNT)).map((entry) => entry.name)).toEqual(["2027-01 Shop invoice.pdf", "Floor bill.pdf"]);
    expect((await call(keep, { body, as: "other" })).status).toBe(404);
  });
  it("asks the worker for a list and for older mail, and refuses a list that is not there", async () => {
    expect((await call(scan, { method: "POST" })).status).toBe(400);
    await project("Shop");
    await email();
    expect((await call(scan, { method: "POST" })).json).toEqual({ ok: true, threads: 1 });
    const { id } = (await call(start, { method: "POST" })).json;
    expect((await call(setup)).json.run).toMatchObject({ id, status: "queued" });
    expect((await call(setup, { as: "other" })).json.run).toBeNull();
    expect((await call(accept, { body: { runId: id, auto: true, projects: [{ name: "X", about: "", threadIds: [] }] } })).status).toBe(404);
  });
});
