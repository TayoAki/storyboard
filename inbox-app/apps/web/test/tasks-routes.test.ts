import { addDays, wallParts } from "@app/core";
import { createSandboxStore, EMPTY_TASK, getTask, listTasks, saveTaskTemplate, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as oneTask from "@/app/api/tasks/[id]/route";
import { POST as archiveEmail } from "@/app/api/tasks/[id]/email/route";
import { POST as setStatus } from "@/app/api/tasks/[id]/status/route";
import { POST as steps } from "@/app/api/tasks/[id]/steps/route";
import { POST as putAway } from "@/app/api/tasks/archive/route";
import { GET as choices } from "@/app/api/tasks/choices/route";
import { POST as makeProject } from "@/app/api/tasks/projects/route";
import { POST as make } from "@/app/api/tasks/route";
import { POST as sample } from "@/app/api/tasks/sample/route";
import { PUT as saveSettings } from "@/app/api/tasks/settings/route";
import { POST as decide } from "@/app/api/tasks/suggestions/[id]/route";
import { parseRule } from "@/lib/rule-schema";
import { navBadges } from "@/lib/nav-badges";
import { ACCOUNT, call, callThroughProxy, OTHER, OTHER_USER, reset, setupDb, USER, VALID_RULE } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const today = wallParts(new Date(), "UTC").day;
const fields = (extra: object = {}) => ({ ...EMPTY_TASK, title: "Send the figures", ...extra });
const made = async (extra: object = {}, more: object = {}) => { const result = await call(make, { body: { fields: fields(extra), ...more } }); expect(result.text).toContain('"ok":true'); return result.json.id as string; };
const email = async (account = ACCOUNT, id = "m1") => {
  await createSandboxStore(db, account).insert({ id, threadId: `t_${id}`, kind: "inbound", fromName: "Dana Reyes", fromEmail: "dana@acme.test", toEmail: "me@mycompany.test", subject: "The figures", body: "Please send the figures by Friday.", labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date() });
  return id;
};
const suggest = async (account = ACCOUNT) => (await db.query<{ id: string }>("insert into task_suggestions (id, mail_account_id, message_id, thread_id, email_from, email_subject, position, title, quote) values ('tsg_1', $1, 'm1', 't_m1', 'Dana', 'The figures', 0, 'Send the figures', 'Please send the figures by Friday.') returning id", [account]))[0]!.id;

describe("making a task", () => {
  it("keeps the email's sender and subject as the mailbox has them, and refuses extra words about it", async () => {
    await email();
    const id = await made({}, { messageId: "m1", steps: ["Open the sheet", "Send it"] });
    expect(await getTask(db, ACCOUNT, id)).toMatchObject({ messageId: "m1", threadId: "t_m1", emailFrom: "Dana Reyes", emailSubject: "The figures", steps: 2, source: "person" });
    expect((await call(make, { body: { fields: fields(), messageId: "m1", emailFrom: "Someone else" } })).status).toBe(400);
  });
  it("does not find another mailbox's email, project or person", async () => {
    await email(OTHER, "m9");
    expect((await call(make, { body: { fields: fields(), messageId: "m9" } })).status).toBe(404);
    const project = (await call(makeProject, { as: "other", body: { name: "Theirs", notes: "", color: 0, dueDay: null } })).json.id;
    expect((await call(make, { body: { fields: fields({ projectId: project }) } })).status).toBeGreaterThanOrEqual(400);
    expect((await call(make, { body: { fields: fields({ assigneeId: OTHER_USER }) } })).status).toBeGreaterThanOrEqual(400);
    expect((await listTasks(db, ACCOUNT)).total).toBe(0);
  });
  it("is refused to someone who may only look", async () => {
    await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ($1, $2, 'viewer')", [OTHER_USER, ACCOUNT]);
    await db.query("update sessions set selected_mailbox_id = $1 where user_id = $2", [ACCOUNT, OTHER_USER]);
    expect((await callThroughProxy(make, { path: "/api/tasks", as: "other", body: { fields: fields() } })).status).toBe(403);
    await db.query("update mailbox_members set role = 'member' where user_id = $1 and mailbox_id = $2", [OTHER_USER, ACCOUNT]);
    expect((await callThroughProxy(make, { path: "/api/tasks", as: "other", body: { fields: fields() } })).status).toBe(200);
    // Settings are the owner's and admins'.
    expect((await callThroughProxy(saveSettings, { path: "/api/tasks/settings", as: "other", method: "PUT", body: { suggestions: true, channelId: null, remindTime: "08:00" } })).status).toBe(403);
    expect((await callThroughProxy(saveSettings, { path: "/api/tasks/settings", method: "PUT", body: { suggestions: true, channelId: null, remindTime: "08:00" } })).status).toBe(200);
  });
});

describe("finishing", () => {
  it("never touches the email; the press on a finished task does, through the worker's queue", async () => {
    await email();
    const id = await made({}, { messageId: "m1" });
    expect((await call(archiveEmail, { params: { id }, body: {} })).status).toBe(400);
    await call(setStatus, { params: { id }, body: { status: "done" } });
    expect(await db.query("select 1 from mailbox_batches")).toHaveLength(0);
    expect(await db.query("select 1 from ai_drafts")).toHaveLength(0);
    expect((await call(archiveEmail, { params: { id }, body: {} })).status).toBe(200);
    expect(await db.query("select kind, status from mailbox_batches")).toEqual([{ kind: "ops", status: "queued" }]);
  });
  it("makes the next of a repeating task once, when pressed five times at the same moment", async () => {
    const id = await made({ dueDay: today, repeat: "FREQ=DAILY" });
    const answers = await Promise.all(Array.from({ length: 5 }, () => call(setStatus, { params: { id }, body: { status: "done" } })));
    expect(answers.map((one) => one.status)).toEqual([200, 200, 200, 200, 200]);
    const open = await listTasks(db, ACCOUNT);
    expect(open.items.map((task) => task.dueDay)).toEqual([addDays(today, 1)]);
  });
  it("puts finished tasks away, not open ones", async () => {
    const [first] = [await made(), await made()];
    await call(setStatus, { params: { id: first }, body: { status: "done" } });
    expect((await call(putAway, { body: {} })).json.count).toBe(1);
    expect([(await listTasks(db, ACCOUNT)).total, (await listTasks(db, ACCOUNT, { view: "done" })).total, (await listTasks(db, ACCOUNT, { view: "archived" })).total]).toEqual([1, 0, 1]);
  });
});

describe("changing", () => {
  it("takes one field at a time, steps, and says no in words", async () => {
    const id = await made({ dueDay: today });
    expect((await call(oneTask.PATCH, { params: { id }, method: "PATCH", body: { assigneeId: USER } })).status).toBe(200);
    expect(await getTask(db, ACCOUNT, id)).toMatchObject({ assigneeId: USER, dueDay: today, title: "Send the figures" });
    expect((await call(steps, { params: { id }, body: { add: "One" } })).status).toBe(200);
    const bad = await call(oneTask.PATCH, { params: { id }, method: "PATCH", body: { dueDay: "2026-02-30" } });
    expect([bad.status, typeof bad.json.error]).toEqual([400, "string"]);
    expect((await call(oneTask.PATCH, { params: { id }, method: "PATCH", body: { source: "rule" } })).status).toBe(400);
  });
});

describe("suggestions", () => {
  it("become a task only by the press, and once", async () => {
    const id = await suggest();
    expect((await listTasks(db, ACCOUNT)).total).toBe(0);
    const answers = await Promise.all([1, 2, 3].map(() => call(decide, { params: { id }, body: { do: "accept" } })));
    expect(answers.some((one) => one.status === 200)).toBe(true);
    const { items } = await listTasks(db, ACCOUNT);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ source: "suggestion", quote: "Please send the figures by Friday.", assigneeId: null, projectId: null, messageId: "m1" });
  });
  it("can be changed first, and turned down", async () => {
    const id = await suggest();
    const changed = await call(make, { body: { fields: fields({ title: "Figures to Dana", priority: "high" }), suggestionId: id } });
    expect(await getTask(db, ACCOUNT, changed.json.id)).toMatchObject({ title: "Figures to Dana", priority: "high", source: "suggestion" });
    expect((await call(decide, { params: { id }, body: { do: "dismiss" } })).status).toBe(400);
  });
});

describe("around it", () => {
  it("counts what is due or late in the menu, and nobody else's", async () => {
    await made({ dueDay: addDays(today, -1) }); await made({ dueDay: today }); await made({ dueDay: addDays(today, 5) });
    expect((await navBadges(ACCOUNT, db)).tasks?.count).toBe(2);
    expect((await navBadges(OTHER, db)).tasks?.count).toBe(0);
  });
  it("offers the mailbox's templates to a rule, and a rule keeps the one chosen", async () => {
    const template = await saveTaskTemplate(db, ACCOUNT, { name: "Invoice", title: "Pay: {subject}", notes: "", priority: "normal", projectId: null, assigneeId: null, dueInDays: 7, dueTime: null, remind: "none", minutes: null, steps: [] });
    if (!template.ok) throw new Error(template.error);
    expect((await call(choices)).json.choices).toEqual([{ value: template.id, label: "Invoice" }]);
    expect((await call(choices, { as: "other" })).json.choices).toEqual([]);
    const parsed = parseRule({ ...VALID_RULE, actions: [{ type: "create_task", params: { templateId: template.id, title: "x" } }] });
    expect(parsed.ok && parsed.rule.actions).toMatchObject([{ type: "create_task", params: { templateId: template.id } }]);
    expect(parseRule({ ...VALID_RULE, actions: [{ type: "create_task" }] }).ok).toBe(true);
    expect(parseRule({ ...VALID_RULE, actions: [{ type: "create_task", params: { templateId: "{{pick one}}" } }] }).ok).toBe(false);
  });
  it("adds sample data to a sandbox once, and to no real mailbox", async () => {
    expect((await call(sample, { body: {} })).status).toBe(200);
    const { total } = await listTasks(db, ACCOUNT, { view: "all" });
    expect(total).toBeGreaterThan(5);
    await call(sample, { body: {} });
    expect((await listTasks(db, ACCOUNT, { view: "all" })).total).toBe(total);
    await reset(db, "gmail");
    expect((await call(sample, { body: {} })).status).toBeGreaterThanOrEqual(400);
    expect((await listTasks(db, ACCOUNT, { view: "all" })).total).toBe(0);
  });
});
