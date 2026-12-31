import { addDays, startOfWeek, type TaskStatus } from "@app/core";
import type { Db } from "./db";
import { getAccount } from "./repo";
import { changeSteps, EMPTY_TASK, insertTask, setTaskStatus, type TaskFields } from "./task-changes";
import { fieldsFromTemplate, saveTaskProject, saveTaskTemplate, type TaskTemplateInput } from "./task-plans";
import { listTaskSteps, taskClock, taskRefuse, type TaskResult } from "./task-store";

/** "Fill with sample data", for sandbox mailboxes only. Made through the same functions as real tasks; nothing is sent. */
export async function addTaskSamples(db: Db, accountId: string, now = new Date()): Promise<TaskResult<{ tasks: number }>> {
  if ((await getAccount(db, accountId))?.provider !== "sandbox") return taskRefuse("Sample data can only be added to a sandbox mailbox.");
  if ((await db.query("select 1 from tasks where mail_account_id = $1 and source = 'sample' limit 1", [accountId])).length) return taskRefuse("The sample data is already here.");
  const { today } = await taskClock(db, accountId, now);
  const monday = startOfWeek(today, 1);
  const project = async (name: string, color: number, due: number | null, notes: string) => { const made = await saveTaskProject(db, accountId, { name, color, dueDay: due === null ? null : addDays(today, due), notes }); return made.ok ? made.id : null; };
  const shop = await project("New shop front", 1, 24, "Everything for the opening on Harbour Street.");
  const books = await project("Year-end books", 2, 12, "What the accountant needs from us.");
  const fair = await project("Spring trade fair", 3, 60, "");

  const steps = ["Check the address and the tax number", "Compare with the order", "Pay it and file the receipt"];
  const template = (input: Partial<TaskTemplateInput> & Pick<TaskTemplateInput, "name" | "title">): TaskTemplateInput => ({ notes: "", priority: "normal", projectId: null, assigneeId: null, dueInDays: null, dueTime: null, remind: "none", minutes: null, steps: [], ...input });
  const invoice = template({ name: "Invoice to pay", title: "Pay: {subject}", projectId: books, dueInDays: 7, remind: "morning", minutes: 15, steps });
  await saveTaskTemplate(db, accountId, invoice);
  await saveTaskTemplate(db, accountId, template({ name: "Call back", title: "Call {sender} back", priority: "high", dueInDays: 1, dueTime: "11:00", remind: "hour", minutes: 20 }));

  type Sample = Partial<TaskFields> & { title: string; status?: TaskStatus; steps?: string[]; ticked?: number };
  const samples: Sample[] = [
    { title: "Send Northwind Bakery the price per branch", priority: "high", projectId: null, dueDay: addDays(today, -2), minutes: 45, notes: "They need it before their board meets." },
    { title: "Approve the sign maker's second drawing", projectId: shop, dueDay: today, dueTime: "15:00", minutes: 20, planDay: today },
    { title: "Collect the fuel receipts", projectId: books, dueDay: today, priority: "low", minutes: 30 },
    { title: "Ask Halden Paper about the late delivery", status: "waiting", projectId: null, dueDay: addDays(today, 1), notes: "Ingrid is checking with the depot." },
    { title: "Choose the floor for the new shop", status: "doing", projectId: shop, dueDay: addDays(today, 3), minutes: 90, planDay: addDays(today, 1), steps: ["Order three samples", "Lay them out in daylight", "Ask for a price with fitting"], ticked: 2 },
    { title: "Book the electrician", projectId: shop, dueDay: addDays(today, 6), remind: "day_before", minutes: 15 },
    { title: "Send the stock count to the accountant", projectId: books, dueDay: addDays(today, 9), minutes: 120, steps: ["Count the back room", "Count the shop floor", "Fill in the sheet"], ticked: 0 },
    { title: "Reserve a stand at the trade fair", projectId: fair, dueDay: addDays(today, 16), priority: "high" },
    { title: "Write the text for the fair leaflet", projectId: fair, dueDay: null },
    { title: "Find someone to water the office plants in August", dueDay: null, priority: "low" },
    { title: "Send out last week's invoices", dueDay: today <= addDays(monday, 1) ? addDays(monday, 1) : addDays(monday, 8), repeat: "FREQ=WEEKLY;BYDAY=TU", remind: "morning", minutes: 40, projectId: books },
    { title: "Back up the shop computer", dueDay: addDays(today, 4), repeat: "FREQ=MONTHLY", minutes: 10 },
    { title: "Sign the lease for Harbour Street", projectId: shop, dueDay: addDays(today, -6), status: "done" },
    { title: "Open the account at the paint supplier", projectId: shop, dueDay: addDays(today, -4), status: "done" },
    { title: "Send the bank statements", projectId: books, dueDay: addDays(today, -3), status: "done" },
  ];
  let made = 0;
  for (const { status, steps: list, ticked, ...fields } of samples) {
    const task = await db.tx((tx) => insertTask(tx, accountId, { ...EMPTY_TASK, ...fields }, { source: "sample", steps: list, now }));
    if (!task.ok || !task.id) continue;
    made++;
    for (const step of (await listTaskSteps(db, accountId, task.id)).slice(0, ticked ?? 0)) await changeSteps(db, accountId, task.id, { id: step.id, done: true });
    if (status) await setTaskStatus(db, accountId, task.id, status, { now });
  }
  const pay = await db.tx((tx) => insertTask(tx, accountId, fieldsFromTemplate(invoice, today, "Pay: Paper order 2214"), { source: "sample", steps, now }));
  return { ok: true, tasks: made + (pay.ok && pay.id ? 1 : 0) };
}
