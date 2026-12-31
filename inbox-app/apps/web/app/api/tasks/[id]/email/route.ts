import { getDb, getTask, NO_TASK, recordTaskEvent, requestMailboxOps } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, refuse } from "../../shared";

/** "Archive the conversation" on a finished task. Only this press does it; the worker makes the change, and it can be undone on the mail screen. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const task = await getTask(getDb(), account.id, (await params).id);
  if (!task) return refuse(404, NO_TASK);
  if (!task.threadId) return refuse(400, "This task is not about an email.");
  if (task.status !== "done") return refuse(400, "Finish the task first.");
  const result = await requestMailboxOps(getDb(), { accountId: account.id, ops: [{ op: "archive", threadId: task.threadId }], label: "Archived after a finished task" });
  if (result.ok) await recordTaskEvent(getDb(), account.id, task.id, "email_archived");
  return answer(result);
}
