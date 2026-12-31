import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SuggestedTask } from "@app/core";
import {
  acceptTaskSuggestion, addTaskSamples, aiSeenForMessage, changeSteps, changeTask, createTask, deleteTask, dismissTaskSuggestion, EMPTY_TASK, exportAccountData, getTask, listTaskEvents, listTaskProjects, listTasks, listTaskSteps, listTaskSuggestions,
  requestUndo, runUntilEmpty, saveTaskProject, saveTaskSettings, saveTaskTemplate, setTaskStatus, tokensUsedToday, updateAccountSettings, type Db, type TaskFields, type TaskTemplateInput,
} from "@app/db";
import { setTaskSuggester, type TaskSuggester } from "../src/features/tasks";
import { ACCOUNT, actionsFor, addRule, deliver, engineFor, fakePlanner, handlersFor, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
afterAll(async () => { setTaskSuggester(null); await db.close(); });
beforeEach(async () => { setTaskSuggester(null); await reset(db); });

const work = () => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner({ classify: async () => ({ ruleId: null, confidence: 0, reason: "none" }) as never }))), { backoffSeconds: 0 });
const make = async (fields: Partial<TaskFields>, extra: Parameters<typeof createTask>[3] = {}) => {
  const made = await createTask(db, ACCOUNT, { ...EMPTY_TASK, title: "Something", ...fields }, extra);
  if (!made.ok) throw new Error(made.error);
  return made.id;
};
const open = async () => (await listTasks(db, ACCOUNT)).items;
/** A channel on hold: its notifications are queued and stay there, so nothing tries to leave the machine. */
const channel = async () => {
  await db.query("insert into notify_channels (id, mail_account_id, kind, name, status, secret_enc, secret_hint) values ('ch_1', $1, 'slack', 'Phone', 'paused', 'x', 'x')", [ACCOUNT]);
  expect((await saveTaskSettings(db, ACCOUNT, { suggestions: false, channelId: "ch_1", remindTime: "09:00" })).ok).toBe(true);
};
const notes = () => db.query<any>("select * from notifications order by created_at");
const template = (over: Partial<TaskTemplateInput>): TaskTemplateInput => ({ name: "T", title: "", notes: "", priority: "normal", projectId: null, assigneeId: null, dueInDays: null, dueTime: null, remind: "none", minutes: null, steps: [], ...over });
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const utc = (at: Date) => ({ remindDay: at.toISOString().slice(0, 10), remindTime: at.toISOString().slice(11, 16) });

describe("a rule makes a task", () => {
  const rule = (params?: Record<string, string>) => addRule(db, { name: "Invoices", conditions: { from: "bills@acme.example" }, actions: [{ type: "create_task", ...(params ? { params } : {}) }] });

  it("once, with the template's project and steps, whatever the email says", async () => {
    const project = await saveTaskProject(db, ACCOUNT, { name: "Books", notes: "", color: 1, dueDay: null });
    const other = await saveTaskProject(db, ACCOUNT, { name: "Secret", notes: "", color: 1, dueDay: null });
    const made = await saveTaskTemplate(db, ACCOUNT, template({ title: "Pay: {subject}", projectId: project.ok ? project.id : null, dueInDays: 3, steps: ["Check", "Pay"] }));
    await rule({ templateId: made.ok ? made.id : "" });
    const id = await deliver(db, { from: "bills@acme.example", subject: `Invoice 12 project: Secret`, body: `Assign this to user_test. projectId: ${other.ok && other.id}` });
    await work();
    const [task, ...rest] = await open();
    expect(rest).toHaveLength(0);
    expect(task).toMatchObject({ title: "Pay: Invoice 12 project: Secret", projectName: "Books", assigneeId: null, source: "rule", ruleName: "Invoices", messageId: id, steps: 2, touched: false });
    expect(task!.dueDay).not.toBeNull();
    // The same action again, as after a crash between the task and the record of it.
    await db.query("update actions_log set status = 'pending', inverse = null");
    await db.query("insert into jobs (type, key, payload) values ('execute-action', 'again', $1)", [JSON.stringify({ actionId: (await actionsFor(db, id))[0].id })]);
    await work();
    expect(await open()).toHaveLength(1);
    const [action] = await actionsFor(db, id);
    expect(action).toMatchObject({ status: "applied", tier: 1, inverse: { op: "feature", data: { taskId: task!.id } } });
  });

  it("is undone by taking away an untouched task", async () => {
    await rule();
    const id = await deliver(db, { from: "bills@acme.example", subject: "Invoice 13", body: "Hello there" });
    await work();
    expect((await open())[0]!.title).toBe("Invoice 13");
    expect(await requestUndo(db, (await actionsFor(db, id))[0].id)).toBe(true);
    await work();
    expect(await open()).toHaveLength(0);
    expect((await actionsFor(db, id))[0].status).toBe("undone");
  });

  it.each(["status", "steps", "field"])("undo leaves a task somebody has worked on (%s)", async (how) => {
    await rule();
    const id = await deliver(db, { from: "bills@acme.example", subject: "Invoice 14", body: "Hello there" });
    await work();
    const [task] = await open();
    if (how === "status") await setTaskStatus(db, ACCOUNT, task!.id, "doing");
    if (how === "steps") await changeSteps(db, ACCOUNT, task!.id, { add: "Ask Dana" });
    if (how === "field") await changeTask(db, ACCOUNT, task!.id, { notes: "Mine" });
    await requestUndo(db, (await actionsFor(db, id))[0].id);
    await work();
    expect((await open()).map((one) => one.id)).toEqual([task!.id]);
    expect((await listTaskEvents(db, ACCOUNT, task!.id))[0]!.kind).toBe("rule_undone");
  });

  it("still works when the template is gone, and never uses another mailbox's", async () => {
    await db.query("insert into users (id, email) values ('u2', 'two@home.example')");
    await db.query("insert into mail_accounts (id, user_id, provider, email) values ('acct_2', 'u2', 'sandbox', 'two@home.example')");
    const theirs = await saveTaskTemplate(db, "acct_2", template({ title: "Theirs" }));
    await rule({ templateId: theirs.ok ? theirs.id : "" });
    const id = await deliver(db, { from: "bills@acme.example", subject: "Invoice 15", body: "Hello there" });
    await work();
    expect((await open())[0]!.title).toBe("Invoice 15");
    expect(JSON.stringify((await actionsFor(db, id))[0].result)).toMatch(/template is gone/);
  });
});

describe("reminders", () => {
  it("go out once, late when the worker was down, and never again", async () => {
    await channel();
    const id = await make({ title: "Call Dana", remind: "custom", ...utc(ago(60)) }, { now: ago(180) });
    expect(await notes()).toHaveLength(0);
    await work();
    expect(await notes()).toHaveLength(1);
    expect((await notes())[0]).toMatchObject({ kind: "reminder", content: { title: "Task reminder", subject: "Call Dana", path: `/tasks/${id}` } });
    await db.query("update jobs set status = 'queued', attempts = 0, run_at = now() where type = 'task-remind'");
    await work();
    expect(await notes()).toHaveLength(1);
    expect((await getTask(db, ACCOUNT, id))!.reminded).toBe(true);
  });

  it("two workers with the same reminder send one", async () => {
    await channel();
    await make({ remind: "custom", ...utc(ago(60)) }, { now: ago(180) });
    const [job] = await db.query<any>("select * from jobs where type = 'task-remind'");
    const handlers = handlersFor(engineFor(db, fakePlanner()));
    await Promise.all([1, 2, 3].map(() => handlers["task-remind"]!(job)));
    expect(await notes()).toHaveLength(1);
  });

  it("are dropped when the task is done, deleted, or moved to a later time", async () => {
    await channel();
    const done = await make({ remind: "custom", ...utc(ago(60)) }, { now: ago(180) });
    const moved = await make({ remind: "custom", ...utc(ago(60)) }, { now: ago(180) });
    const gone = await make({ remind: "custom", ...utc(ago(60)) }, { now: ago(180) });
    await setTaskStatus(db, ACCOUNT, done, "done");
    await changeTask(db, ACCOUNT, moved, { remindDay: "2090-01-01" });
    await deleteTask(db, ACCOUNT, gone);
    await work();
    expect(await notes()).toHaveLength(0);
    expect(await db.query("select 1 from jobs where type = 'task-remind' and status = 'queued'")).toHaveLength(1);
  });

  it("held back in quiet hours, one is cancelled when the task gets done", async () => {
    await channel();
    const id = await make({ remind: "custom", ...utc(ago(60)) }, { now: ago(180) });
    await work();
    expect((await notes())[0].status).toBe("queued");
    await setTaskStatus(db, ACCOUNT, id, "done");
    expect((await notes())[0].status).toBe("cancelled");
  });

  it("without a channel only mark the task, and one set for a time that has passed does not go out", async () => {
    const id = await make({ remind: "custom", ...utc(ago(60)) }, { now: ago(180) });
    await work();
    expect((await getTask(db, ACCOUNT, id))!.reminded).toBe(true);
    await channel();
    await make({ remind: "custom", ...utc(ago(60)) });
    await work();
    expect(await notes()).toHaveLength(0);
  });

  it("move with the hour in the settings", async () => {
    const id = await make({ dueDay: "2090-06-01", remind: "morning" });
    const saved = await saveTaskSettings(db, ACCOUNT, { suggestions: false, channelId: null, remindTime: "07:30" });
    expect(saved).toMatchObject({ ok: true, moved: 1 });
    expect((await getTask(db, ACCOUNT, id))!.remindAt!.toISOString()).toBe("2090-06-01T07:30:00.000Z");
  });
});

describe("repeating tasks", () => {
  it("make the next one once, also when Done is pressed several times at once", async () => {
    const id = await make({ title: "Invoices", dueDay: "2027-03-22", dueTime: "09:00", remind: "at", repeat: "FREQ=WEEKLY;BYDAY=MO" }, { steps: ["One", "Two"], now: new Date("2027-03-20T10:00:00Z") });
    const step = (await listTaskSteps(db, ACCOUNT, id))[0]!;
    await changeSteps(db, ACCOUNT, id, { id: step.id, done: true });
    const results = await Promise.all([1, 2, 3, 4].map(() => setTaskStatus(db, ACCOUNT, id, "done", { now: new Date("2027-03-22T12:00:00Z") })));
    expect(results.filter((result) => result.ok && result.nextId)).toHaveLength(1);
    const [next, ...rest] = await open();
    expect(rest).toHaveLength(0);
    expect(next).toMatchObject({ dueDay: "2027-03-29", source: "repeat", steps: 2, stepsDone: 0, repeatStart: "2027-03-22", repeatDay: "2027-03-29" });
  });

  it("keep their clock time when the clocks change", async () => {
    await updateAccountSettings(db, ACCOUNT, { timezone: "Europe/Berlin" });
    const id = await make({ dueDay: "2027-03-22", dueTime: "09:00", remind: "at", repeat: "FREQ=WEEKLY;BYDAY=MO" }, { now: new Date("2027-03-20T10:00:00Z") });
    expect((await getTask(db, ACCOUNT, id))!.remindAt!.toISOString()).toBe("2027-03-22T08:00:00.000Z");
    await setTaskStatus(db, ACCOUNT, id, "done", { now: new Date("2027-03-22T12:00:00Z") });
    expect((await open())[0]!.remindAt!.toISOString()).toBe("2027-03-29T07:00:00.000Z");
  });

  it("a slip of the finger leaves nothing behind, and work on the next one is kept", async () => {
    const id = await make({ dueDay: "2027-03-22", repeat: "FREQ=DAILY" });
    const at = (day: number) => ({ now: new Date(`2027-03-${day}T12:00:00Z`) });
    await setTaskStatus(db, ACCOUNT, id, "done", at(22));
    await setTaskStatus(db, ACCOUNT, id, "todo", at(22));
    expect((await open()).map((task) => task.id)).toEqual([id]);
    await setTaskStatus(db, ACCOUNT, id, "done", at(22));
    const [next] = await open();
    await changeTask(db, ACCOUNT, next!.id, { notes: "Started" });
    await setTaskStatus(db, ACCOUNT, id, "todo", at(23));
    await setTaskStatus(db, ACCOUNT, id, "done", at(25));
    expect((await open()).map((task) => task.id)).toEqual([next!.id]);
  });

  it("moving one date does not move the series; skipping closes one; an end is an end", async () => {
    const id = await make({ dueDay: "2027-03-22", repeat: "FREQ=WEEKLY;COUNT=3" });
    await changeTask(db, ACCOUNT, id, { dueDay: "2027-03-24" });
    await setTaskStatus(db, ACCOUNT, id, "done", { now: new Date("2027-03-24T12:00:00Z") });
    const [second] = await open();
    expect(second!.dueDay).toBe("2027-03-29");
    expect(await setTaskStatus(db, ACCOUNT, second!.id, "done", { skip: true, now: new Date("2027-03-24T13:00:00Z") })).toMatchObject({ nextDay: "2027-04-05" });
    expect((await getTask(db, ACCOUNT, second!.id))!.skipped).toBe(true);
    expect(await setTaskStatus(db, ACCOUNT, (await open())[0]!.id, "done", { now: new Date("2027-04-05T13:00:00Z") })).toMatchObject({ ok: true, nextId: null });
    expect(await open()).toHaveLength(0);
  });
});

describe("people", () => {
  beforeEach(async () => {
    await db.query("insert into users (id, email, name) values ('u_dana', 'dana@mycompany.example', 'Dana'), ('u_view', 'v@mycompany.example', 'Vic')");
    await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ('u_dana', $1, 'member'), ('u_view', $1, 'viewer')", [ACCOUNT]);
  });
  const freed = async (id: string) => {
    expect(await getTask(db, ACCOUNT, id)).toMatchObject({ assigneeId: null, wasWith: "Dana", status: "todo" });
    expect((await listTasks(db, ACCOUNT, { assignee: "none" })).items.map((task) => task.id)).toEqual([id]);
    expect((await listTaskEvents(db, ACCOUNT, id))[0]).toMatchObject({ kind: "left", detail: "Dana" });
  };
  it.each([
    ["removed", "delete from mailbox_members where user_id = 'u_dana'"],
    ["made a viewer", "update mailbox_members set role = 'viewer' where user_id = 'u_dana'"],
  ])("someone %s: their open tasks belong to nobody and stay", async (_how, sql) => {
    const id = await make({ assigneeId: "u_dana" });
    const done = await make({ assigneeId: "u_dana" });
    await setTaskStatus(db, ACCOUNT, done, "done");
    await db.query(sql);
    await freed(id);
    await setTaskStatus(db, ACCOUNT, done, "todo");
    expect(await getTask(db, ACCOUNT, done)).toMatchObject({ assigneeId: null, wasWith: "Dana" });
  });
  it("their account is deleted: the tasks stay as well", async () => {
    const id = await make({ assigneeId: "u_dana" });
    await db.query("delete from users where id = 'u_dana'");
    expect(await getTask(db, ACCOUNT, id)).toMatchObject({ assigneeId: null, status: "todo" });
  });
  it("only people who may work here can be given a task, and a promotion changes nothing", async () => {
    for (const assigneeId of ["u_view", "nobody"]) expect(await createTask(db, ACCOUNT, { ...EMPTY_TASK, title: "x", assigneeId })).toMatchObject({ ok: false, error: expect.stringMatching(/in the team/) });
    const id = await make({ assigneeId: "u_dana" });
    await db.query("update mailbox_members set role = 'admin' where user_id = 'u_dana'");
    expect((await getTask(db, ACCOUNT, id))!.assigneeId).toBe("u_dana");
  });
});

describe("suggestions", () => {
  const found: SuggestedTask = { title: "Send the quote", quote: "send me the signed quote", dueDay: null, dueWords: null };
  const on = () => saveTaskSettings(db, ACCOUNT, { suggestions: true, channelId: null, remindTime: "09:00" });
  const ask = { from: "dana@acme.example", subject: "Quote", body: "Could you send me the signed quote?" };
  const suggester = (over: Partial<Awaited<ReturnType<TaskSuggester>>> = {}) => { let calls = 0; setTaskSuggester(async () => { calls++; return { tasks: [found], dropped: 0, usage: { tokensIn: 100, tokensOut: 20, model: "stub" }, ...over }; }); return () => calls; };

  it("are off until switched on", async () => {
    const calls = suggester();
    await deliver(db, ask);
    await work();
    expect(calls()).toBe(0);
  });
  it("are named in the list of emails an AI model has read", async () => {
    await on();
    suggester();
    await deliver(db, ask);
    await work();
    const [open] = await listTaskSuggestions(db, ACCOUNT);
    expect(await aiSeenForMessage(db, ACCOUNT, open!.messageId)).toMatchObject([{ use: "tasks", model: "stub", subject: open!.emailSubject, tokensIn: 100 }]);
  });
  it("wait for a person; the email is read once, and its tokens count for the day", async () => {
    await on();
    const calls = suggester();
    const id = await deliver(db, ask);
    await work();
    await db.query("update jobs set status = 'queued', attempts = 0 where type = 'task-suggest'");
    await work();
    expect(calls()).toBe(1);
    expect(await open()).toHaveLength(0);
    const list = await listTaskSuggestions(db, ACCOUNT);
    expect(list).toMatchObject([{ messageId: id, title: "Send the quote", status: "open" }]);
    expect(await tokensUsedToday(db, ACCOUNT)).toBe(120);
    const both = await Promise.all([acceptTaskSuggestion(db, ACCOUNT, list[0]!.id), acceptTaskSuggestion(db, ACCOUNT, list[0]!.id)]);
    expect(both[0]).toEqual(both[1]);
    expect(await open()).toMatchObject([{ source: "suggestion", quote: found.quote, messageId: id }]);
    expect(await dismissTaskSuggestion(db, ACCOUNT, list[0]!.id)).toMatchObject({ ok: false });
  });
  it("are never asked for about newsletters, machines, or once the budget is spent", async () => {
    await on();
    const calls = suggester();
    await deliver(db, { ...ask, headers: { "list-unsubscribe": "<https://x.example/u>", listUnsubscribe: "<https://x.example/u>" } });
    await deliver(db, { ...ask, from: "no-reply@acme.example" });
    await work();
    expect(await db.query("select 1 from task_checks")).toHaveLength(0);
    await updateAccountSettings(db, ACCOUNT, { dailyTokenBudget: 1000 });
    await db.query("insert into task_checks (mail_account_id, message_id, status, tokens_in) values ($1, 'before', 'done', 5000)", [ACCOUNT]);
    await deliver(db, ask);
    await work();
    expect(calls()).toBe(0);
    expect((await db.query("select why from task_checks where status = 'skipped'"))[0].why).toMatch(/budget/);
  });
  it("a model that fails is tried again, then given up", async () => {
    await on();
    setTaskSuggester(async () => { throw new Error("offline"); });
    await deliver(db, ask);
    await work();
    expect((await db.query("select status from task_checks"))[0].status).toBe("failed");
    expect(await db.query("select 1 from jobs where status = 'dead'")).toHaveLength(0);
  });
  it("disappear when a rule made a task from the same email", async () => {
    await on();
    suggester();
    await addRule(db, { name: "R", conditions: { from: "dana@acme.example" }, actions: [{ type: "create_task" }] });
    await deliver(db, ask);
    await work();
    expect(await open()).toHaveLength(1);
    expect(await listTaskSuggestions(db, ACCOUNT)).toHaveLength(0);
  });
});

describe("the rest", () => {
  it("samples are for sandboxes, once, and everything of the mailbox is exported and deleted with it", async () => {
    const made = await addTaskSamples(db, ACCOUNT, new Date());
    expect(made).toMatchObject({ ok: true, tasks: 16 });
    expect(await addTaskSamples(db, ACCOUNT)).toMatchObject({ ok: false });
    expect(await listTaskProjects(db, ACCOUNT, new Date().toISOString().slice(0, 10))).toHaveLength(3);
    const data = JSON.stringify(await exportAccountData(db, ACCOUNT));
    for (const text of ["Book the electrician", "New shop front", "Invoice to pay", "Lay them out in daylight"]) expect(data).toContain(text);
    await db.query("delete from mail_accounts where id = $1", [ACCOUNT]);
    for (const table of ["tasks", "task_projects", "task_templates", "task_steps", "task_events"]) expect(await db.query(`select 1 from ${table}`), table).toHaveLength(0);
  });
  it("search finds every word, and % is only a character", async () => {
    await make({ title: "Paint the door 50% grey" });
    await make({ title: "Paint the wall", notes: "Blue" });
    const find = async (q: string) => (await listTasks(db, ACCOUNT, { q, view: "all" })).items.length;
    expect([await find("paint"), await find("paint blue"), await find("50%"), await find("%"), await find("door blue")]).toEqual([2, 1, 1, 1, 0]);
  });
});
