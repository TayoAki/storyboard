import { aiConfigFromEnv, suggestTasks } from "@app/ai";
import { dayLabel, dueWords, noSuggestionReason, type Message } from "@app/core";
import {
  closeTaskCheck, createTaskByRule, enqueue, getAccount, getChannel, getTask, getTaskSettings, loadEngineSettings, queueNotification, queueSuggestion, reminderKey, saveSuggestions,
  suggestionWaiting, TASK_REMIND_JOB, TASK_SUGGEST_JOB, takeReminder, taskClock, undoTaskByRule,
} from "@app/db";
import { onMessage, registerAction, registerHandler } from "../hooks";

/** Tasks in the worker: the rule action, reminders, and the AI's suggestions. */

// ---- the rule action ----

registerAction("create_task", {
  async run({ engine, account, provider, messageId, actionId, params }) {
    const message = await provider.getMessage(messageId);
    const [rule] = await engine.db.query<{ rule_name: string | null }>("select rule_name from actions_log where id = $1", [actionId]);
    const made = await createTaskByRule(engine.db, {
      accountId: account.id, actionId, ruleName: rule?.rule_name ?? null, templateId: params.templateId, from: message.from,
      email: { messageId, threadId: message.threadId, from: message.from.name || message.from.email, subject: message.subject },
    });
    return { result: { taskId: made.taskId, ...(made.note ? { note: made.note } : {}) }, ...(made.mine ? { undoData: { taskId: made.taskId } } : {}) };
  },
  async undo({ engine, account, actionId }) {
    await undoTaskByRule(engine.db, account.id, actionId);
  },
});

// ---- reminders ----

const nextHour = () => new Date((Math.floor(Date.now() / 3_600_000) + 1) * 3_600_000);

registerHandler(TASK_REMIND_JOB, async ({ db }, job) => {
  const accountId = String(job.payload.accountId);
  const taskId = String(job.payload.taskId);
  const task = await getTask(db, accountId, taskId);
  // Done, sent already, or moved to a time that has a job of its own.
  if (!task || task.status === "done" || task.reminded || !task.remindAt || task.remindAt.getTime() > Date.now()) return;
  const account = await getAccount(db, accountId);
  if (!account) return;
  if (account.status !== "active") {
    const runAt = nextHour(); // late rather than forgotten
    return void (await enqueue(db, { type: TASK_REMIND_JOB, key: `${TASK_REMIND_JOB}:${taskId}:wait:${runAt.getTime()}`, payload: job.payload, runAt }));
  }
  const { channelId } = await getTaskSettings(db, accountId);
  const channel = channelId ? await getChannel(db, accountId, channelId) : null;
  const { today } = await taskClock(db, accountId);
  // Marked and queued together: either both happened or neither did. Quiet hours and the hourly limit are the channel's business.
  await db.tx(async (tx) => {
    const due = await takeReminder(tx, accountId, taskId);
    if (!due || !channel) return; // without a channel the reminder shows on the Today screen only
    const when = due.dueDay ? `Due ${dueWords(due.dueDay, today)?.replace(/^(Today|Tomorrow|Overdue)/, (word) => word.toLowerCase()) ?? dayLabel(due.dueDay)}${due.dueTime ? ` at ${due.dueTime}` : ""}` : "You asked to be reminded";
    await queueNotification(tx, {
      accountId, channelId: channel.id, kind: "reminder", dedupeKey: reminderKey(taskId, due.at),
      content: { title: due.assignee ? `Task reminder for ${due.assignee}` : "Task reminder", subject: due.title, why: when.replace("Due overdue", "Overdue"), path: `/tasks/${taskId}` },
    });
  });
});

// ---- suggestions ----

export type TaskSuggester = (input: { message: Message; owner: string; today: string }, model: string) => ReturnType<typeof suggestTasks>;
let override: TaskSuggester | null = null;
/** Tests use a stand-in for the model. Pass null to go back to the configured one. */
export function setTaskSuggester(next: TaskSuggester | null): void {
  override = next;
}
const configured: TaskSuggester = (input, model) => {
  const config = aiConfigFromEnv();
  return suggestTasks({ ...config, classifyModel: model || config.classifyModel }, input);
};

/** Newsletters, machines, calendar mail and the user's own mail never get this far. */
onMessage("tasks", async ({ engine, account, message }) => {
  if (noSuggestionReason(message)) return;
  await queueSuggestion(engine.db, account.id, message.id);
});

registerHandler(TASK_SUGGEST_JOB, async (engine, job) => {
  const { db } = engine;
  const accountId = String(job.payload.accountId);
  const messageId = String(job.payload.messageId);
  if (!(await suggestionWaiting(db, accountId, messageId))) return;
  const skip = (why: string) => closeTaskCheck(db, accountId, messageId, "skipped", why);
  const account = await getAccount(db, accountId);
  if (!account || account.status !== "active") return skip("The mailbox is not connected");
  if (!(await getTaskSettings(db, accountId)).suggestions) return skip("Suggestions were switched off");
  const settings = await loadEngineSettings(db, accountId, engine.deploymentModels ?? { classifyModel: "", draftModel: "" });
  if (settings.overBudget) return skip("The daily AI budget or the plan’s limit was used up");
  try {
    const message = await engine.providerFor(account).getMessage(messageId);
    const { today } = await taskClock(db, accountId, message.receivedAt);
    const found = await (override ?? configured)({ message, owner: account.email, today }, settings.classifyModel);
    await saveSuggestions(db, accountId, { messageId, threadId: message.threadId, from: message.from.name || message.from.email, subject: message.subject }, found);
  } catch (error) {
    if (job.attempts < job.max_attempts) throw error;
    console.error("[tasks]", error instanceof Error ? error.message : error);
    await closeTaskCheck(db, accountId, messageId, "failed", "The AI service did not answer");
  }
});
