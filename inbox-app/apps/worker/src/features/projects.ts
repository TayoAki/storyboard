import { aiConfigFromEnv, fileIntoProjects, suggestProjects, type MailGlance } from "@app/ai";
import {
  applyFiling, bulkSenders, FILE_BATCH, finishProjectRun, getAccount, glanceAt, listFiledThreadIds, loadEngineSettings, mailboxHas, noteFilingProblem, noteProjectMail, PROJECT_FILE_JOB, PROJECT_SCAN, PROJECT_SUGGEST_JOB, projectChoices, queueProjectWork,
  recordThread, startProjectRun, unreadProjectThreads, waitingProjectThreads,
} from "@app/db";
import { onMessage, registerHandler } from "../hooks";

/** Projects in the worker: the first list of them, and filing mail into them. The mailbox itself is only read. */

export type ProjectModel = {
  suggest: (input: Parameters<typeof suggestProjects>[1], model: string) => ReturnType<typeof suggestProjects>;
  file: (input: Parameters<typeof fileIntoProjects>[1], model: string) => ReturnType<typeof fileIntoProjects>;
};
let override: ProjectModel | null = null;
/** Tests use a stand-in for the model. Pass null to go back to the configured one. */
export function setProjectModel(next: ProjectModel | null): void {
  override = next;
}
class NoModel extends Error {}
const SIDE_BY_SIDE = 5;
const config = (classifyModel: string) => {
  const env = aiConfigFromEnv();
  if (!env.apiKey) throw new NoModel("No AI key is set on this server (LLM_API_KEY)");
  return { ...env, classifyModel: classifyModel || env.classifyModel };
};
const configured: ProjectModel = { suggest: async (input, model) => suggestProjects(config(model), input), file: async (input, model) => fileIntoProjects(config(model), input) };
const problem = (error: unknown) => (error instanceof NoModel ? error.message : "The AI service did not answer");

/** Everything that arrives within half a minute is looked at together. */
onMessage("projects", async ({ engine, account, message }) => {
  if (await noteProjectMail(engine.db, account.id, message.threadId)) await queueProjectWork(engine.db, account.id, 30);
});

registerHandler(PROJECT_SUGGEST_JOB, async (engine, job) => {
  const { db } = engine;
  const { accountId, runId } = job.payload as { accountId: string; runId: string };
  if (!(await startProjectRun(db, runId))) return;
  const account = await getAccount(db, accountId);
  if (!account || account.status !== "active") return finishProjectRun(db, runId, { error: "The mailbox is not connected" });
  const settings = await loadEngineSettings(db, accountId, engine.deploymentModels ?? { classifyModel: "", draftModel: "" });
  if (settings.overBudgetWhy) return finishProjectRun(db, runId, { error: settings.overBudgetWhy });
  try {
    const provider = engine.providerFor(account);
    const filed = new Set(await listFiledThreadIds(db, accountId));
    const bulk = new Set(await bulkSenders(db, accountId));
    const emails: MailGlance[] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof provider.listThreads>> = await provider.listThreads({ view: "all", limit: 100, cursor: cursor ?? undefined });
      for (const thread of page.threads) {
        const who = thread.participants[0];
        if (who && !filed.has(thread.threadId) && !bulk.has(who.email.toLowerCase())) emails.push({ threadId: thread.threadId, from: who.name ? `${who.name} <${who.email}>` : who.email, subject: thread.subject, text: thread.snippet });
      }
      cursor = page.nextCursor;
    } while (cursor && emails.length < PROJECT_SCAN);
    if (emails.length < 2) return finishProjectRun(db, runId, { proposal: [] });
    const shown = emails.slice(0, PROJECT_SCAN);
    const existing = (await projectChoices(db, accountId)).map((project) => project.name);
    const { projects, usage } = await (override ?? configured).suggest({ owner: account.email, existing, emails: shown }, settings.classifyModel);
    const known = new Set(existing.map((name) => name.toLowerCase()));
    const byId = new Map(shown.map((email) => [email.threadId, email]));
    await finishProjectRun(db, runId, {
      proposal: projects.map(({ name, about, threadIds }) => ({
        name, about, exists: known.has(name.toLowerCase()), threads: threadIds.map((threadId) => ({ threadId, subject: byId.get(threadId)!.subject, from: byId.get(threadId)!.from.replace(/\s*<[^<>]*>$/, "") })),
      })),
    }, usage);
  } catch (error) {
    if (!(error instanceof NoModel) && job.attempts < job.max_attempts) throw error;
    console.error("[projects]", error instanceof Error ? error.message : error);
    await finishProjectRun(db, runId, { error: problem(error) });
  }
});

registerHandler(PROJECT_FILE_JOB, async (engine, job) => {
  const { db } = engine;
  const accountId = String(job.payload.accountId);
  const account = await getAccount(db, accountId);
  if (!account || account.status !== "active" || !(await mailboxHas(db, accountId, "filing"))) return;
  // One at a time for a mailbox, or two workers would ask the AI about the same conversations.
  const busy = await db.query("select 1 from jobs where type = $1 and status = 'running' and id < $2 and payload->>'accountId' = $3", [PROJECT_FILE_JOB, job.id, accountId]);
  if (busy.length > 0) return queueProjectWork(db, accountId, 30);
  const provider = engine.providerFor(account);
  const copyNames = async () => {
    for (let ids = await unreadProjectThreads(db, accountId); ids.length > 0; ids = await unreadProjectThreads(db, accountId)) {
      for (const id of ids) await recordThread(db, accountId, id, provider);
    }
  };
  await copyNames();
  // A few batches side by side, then the queue again: other work for this and other mailboxes gets its turn in between.
  const waiting = await waitingProjectThreads(db, accountId, FILE_BATCH * SIDE_BY_SIDE);
  if (waiting.length === 0) return;
  const projects = await projectChoices(db, accountId);
  const settings = await loadEngineSettings(db, accountId, engine.deploymentModels ?? { classifyModel: "", draftModel: "" });
  if (projects.length > 0 && settings.overBudgetWhy) return void await noteFilingProblem(db, accountId, settings.overBudgetWhy); // the next email brings them up again
  const none = (threadId: string) => ({ threadId, projectId: null, confidence: 0, reason: "" });
  const fileBatch = async (ids: string[]) => {
    const glances = projects.length === 0 ? [] : (await Promise.all(ids.map((id) => glanceAt(provider, id)))).filter((glance) => glance !== null);
    const gone = ids.filter((id) => !glances.some((glance) => glance.threadId === id));
    const { answers, usage } = glances.length === 0 ? { answers: [], usage: undefined } : await (override ?? configured).file({ projects, emails: glances }, settings.classifyModel);
    await applyFiling(db, accountId, settings.confidenceThreshold, [...answers, ...gone.map(none)], usage);
  };
  const batches = Array.from({ length: Math.ceil(waiting.length / FILE_BATCH) }, (_, index) => waiting.slice(index * FILE_BATCH, (index + 1) * FILE_BATCH));
  const failed = (await Promise.allSettled(batches.map(fileBatch))).find((result) => result.status === "rejected");
  await copyNames();
  if (failed) {
    const error: unknown = failed.reason;
    if (!(error instanceof NoModel) && job.attempts < job.max_attempts) throw error;
    console.error("[projects]", error instanceof Error ? error.message : error);
    return void await noteFilingProblem(db, accountId, problem(error));
  }
  if ((await waitingProjectThreads(db, accountId, 1)).length > 0) await queueProjectWork(db, accountId);
});
