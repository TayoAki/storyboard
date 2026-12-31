import { aiConfigFromEnv, categorizeSenders, type CategorizeAnswer, type CategorizeInput } from "@app/ai";
import type { ModelUsage } from "@app/core";
import {
  applyRunBatch, assignByRule, categoryBudgetReached, CATEGORY_NEW_JOB, CATEGORY_RUN_JOB, CategoryError, createCategoryRun, finishCategoryRun, getAccount,
  listCategories, loadEngineSettings, nextRunSenders, queueNewSenders, senderCategoryName, undoRuleCategory, type Job, type SenderVerdict,
} from "@app/db";
import { onMessage, registerAction, registerHandler, registerMessageEnricher } from "../hooks";
import type { Engine } from "../pipeline";

/** Sender categories in the worker: the rule condition, the rule action, and sorting senders with AI. */

/** `classifyModel` is the account's own choice, or the deployment's. */
export type CategoryModel = (input: CategorizeInput, classifyModel: string) => Promise<{ answers: CategorizeAnswer[]; usage?: ModelUsage }>;
let override: CategoryModel | null = null;
/** Swap the model step (tests use a stub). Pass null to go back to the configured model. */
export function setCategoryModel(next: CategoryModel | null): void {
  override = next;
}
const configured: CategoryModel = (input, classifyModel) => {
  const config = aiConfigFromEnv();
  if (!config.apiKey) throw new NoModel("No AI key is set on this server (LLM_API_KEY)");
  return categorizeSenders({ ...config, classifyModel: classifyModel || config.classifyModel }, input);
};
class NoModel extends Error {}

registerMessageEnricher("sender-category", async ({ engine, account, message }) => {
  if (message.isOutbound) return {};
  const name = await senderCategoryName(engine.db, account.id, message.from.email);
  return name ? { senderCategory: name } : {};
});

registerAction("set_category", {
  async run({ engine, account, provider, messageId, actionId, params }) {
    if (!params.category?.trim()) throw new Error("The rule does not say which category");
    const { from } = await provider.getMessage(messageId);
    const done = await assignByRule(engine.db, { accountId: account.id, email: from.email, category: params.category, actionId });
    return { result: { note: done.note }, ...(done.changed ? { undoData: { historyId: done.historyId } } : {}) };
  },
  async undo({ engine, account, actionId }) {
    await undoRuleCategory(engine.db, account.id, actionId);
  },
});

/** With automatic sorting on, a new sender is looked at within a few minutes, together with whoever else is new. */
onMessage("categories", async ({ engine, account, message, reprocessed }) => {
  if (message.isOutbound || reprocessed) return;
  if (await senderCategoryName(engine.db, account.id, message.from.email)) return;
  await queueNewSenders(engine.db, account.id);
});

registerHandler(CATEGORY_NEW_JOB, async ({ db }, job) => {
  const accountId = String(job.payload.accountId);
  if ((await getAccount(db, accountId))?.status !== "active") return;
  if (await categoryBudgetReached(db, accountId)) return; // tomorrow's new sender brings them up again
  try {
    await createCategoryRun(db, accountId, { scope: "new" });
  } catch (error) {
    if (!(error instanceof CategoryError)) throw error;
    // Nobody new, no categories, or a run is going on: in the last case, come back after it.
    if ((await db.query("select 1 from category_runs where mail_account_id = $1 and status in ('queued', 'running')", [accountId])).length > 0) await queueNewSenders(db, accountId);
  }
});

const text = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** The model answered, but not in a usable form. Anything else (network, quota, no key) is a failure to ask. */
const isBadAnswer = (error: unknown) => error instanceof Error && (error.name === "ZodError" || error.name === "$ZodError" || error.message === "Model did not return JSON");

/**
 * Sort the senders of a run, several per question. Resumes where it stopped
 * after a restart. A batch the model answers badly twice is marked failed and
 * the run goes on; when the model cannot be reached the job is retried, and
 * the run fails after the last attempt.
 */
export async function runCategories(engine: Engine, job: Job): Promise<void> {
  const { db } = engine;
  const { accountId, runId } = job.payload as { accountId: string; runId: string };
  const account = await getAccount(db, accountId);
  if (!account || account.status !== "active") return finishCategoryRun(db, runId, "failed", "The mailbox is not connected");
  await db.query("update category_runs set status = 'running', started_at = coalesce(started_at, now()) where id = $1 and status = 'queued'", [runId]);

  try {
    for (;;) {
      const [run] = await db.query<{ status: string }>("select status from category_runs where id = $1", [runId]);
      if (run?.status !== "running") return; // finished, or cancelled by the user
      const senders = await nextRunSenders(db, accountId, runId);
      if (senders.length === 0) return finishCategoryRun(db, runId, "done");
      if (await categoryBudgetReached(db, accountId)) return finishCategoryRun(db, runId, "budget", "Your daily AI budget is used up. The senders that are left can be sorted tomorrow.");
      // Tell the queue this long job is alive, so it is not handed to a second worker.
      await db.query("update jobs set locked_at = now() where id = $1 and status = 'running'", [job.id]);

      const settings = await loadEngineSettings(db, accountId, engine.deploymentModels ?? { classifyModel: "", draftModel: "" });
      const input = { categories: await listCategories(db, accountId), senders };
      if (input.categories.length === 0) return finishCategoryRun(db, runId, "failed", "There are no categories to sort senders into.");
      const answered = await ask(input, settings.classifyModel);
      const verdicts: SenderVerdict[] = answered
        ? answered.answers.map(({ missing, ...answer }) => ({ ...answer, failed: missing }))
        : senders.map(({ senderId }) => ({ senderId, categoryId: null, categoryName: null, confidence: 0, reason: "The AI's answer could not be used", failed: true }));
      await applyRunBatch(db, { accountId, runId, threshold: settings.confidenceThreshold, verdicts, usage: answered?.usage });
    }
  } catch (error) {
    if (!(error instanceof NoModel) && job.attempts < job.max_attempts) throw error;
    await finishCategoryRun(db, runId, "failed", error instanceof NoModel ? error.message : `The AI could not be reached: ${text(error)}`);
  }
}

/** Ask once, and once more when the answer was unusable. Null when both were. */
async function ask(input: CategorizeInput, model: string) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await (override ?? configured)(input, model);
    } catch (error) {
      if (!isBadAnswer(error)) throw error;
    }
  }
  return null;
}

registerHandler(CATEGORY_RUN_JOB, runCategories);
