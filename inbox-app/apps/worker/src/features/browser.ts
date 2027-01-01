import { AssistantError, aiConfigFromEnv, nextBrowseStep, type LlmConfig } from "@app/ai";
import { BrowserError, BrowserSession, browserHostFromEnv, type BrowserHost, type PageView } from "@app/browser";
import { BROWSE_LIMITS, browseLabel, ruleOnBrowse, type BrowseAction, type PageElement } from "@app/core";
import {
  addBrowserStep, BROWSE_CLEANUP_JOB, BROWSE_JOB, browserRunById, browserSteps, clearBrowserSession, finishBrowserRun, moveBrowserRun, noteBrowserSession, queueBrowse, settleBrowserStep,
  takeAllowedStep, type BrowserRun, type BrowserStep, type Db,
} from "@app/db";
import { isPublicAddress } from "@app/mail";
import { registerHandler } from "../hooks";

/**
 * The AI's web browser. Each job does one short thing (ask for a machine, look
 * whether it is ready, take one step) and queues the next, so mail is never
 * held up behind a slow page and a person can stop it between any two steps.
 *
 * A step is written down before it is done. A job that finds one half done was
 * cut off in the middle: the run ends there, because pressing a button twice
 * could order something twice.
 */
type BrowseAi = LlmConfig & { model: string };
let override: { host: BrowserHost | null; ai: BrowseAi } | null = null;
/** Tests bring their own browser and model. Null goes back to the environment. */
export function configureBrowser(next: typeof override): void {
  override = next;
}
let host: BrowserHost | null | undefined;
const theHost = () => (override ? override.host : (host ??= browserHostFromEnv(isPublicAddress)));
function browseAi(): BrowseAi {
  if (override) return override.ai;
  const env = aiConfigFromEnv();
  return { baseUrl: env.baseUrl, apiKey: env.apiKey, model: process.env.BROWSER_MODEL || env.draftModel };
}

const PREPARE_MINUTES = 8;
const OFF = "The browser is not set up on this server. It needs RENDER_API_KEY, or BROWSER_PATH for development.";
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};

registerHandler(BROWSE_JOB, async ({ db }, job) => {
  const run = await browserRunById(db, String(job.payload.runId));
  if (!run) return;
  try {
    await advance(db, run);
  } catch (error) {
    if (!(error instanceof BrowserError)) console.error("[browser]", error instanceof Error ? error.message : error);
    await finishBrowserRun(db, run.id, { error: readable(error) });
  }
});

/** Throw the machine away. Also runs for a run that failed or was stopped while its machine was being asked for. */
registerHandler(BROWSE_CLEANUP_JOB, async ({ db }, job) => {
  const run = await browserRunById(db, String(job.payload.runId));
  const browser = theHost();
  if (!run?.session || !browser || browser.kind !== run.host) return;
  await browser.stop(run.session);
  await clearBrowserSession(db, run.id);
});

async function advance(db: Db, run: BrowserRun): Promise<void> {
  if (run.status === "needs_ok") {
    // This is the wake-up set when the question was asked. An answer queues a job of its own.
    if (Date.now() - run.updatedAt.getTime() > (BROWSE_LIMITS.openMinutes - 1) * 60_000) await finishBrowserRun(db, run.id, { error: "You did not answer in time, so the browser was closed." });
    return;
  }
  if (!["queued", "preparing", "working"].includes(run.status)) return;
  const browser = theHost();
  if (!browser) throw new BrowserError(OFF);
  if (run.status === "queued") {
    // Short, because on this computer it becomes part of a socket's path, which may not exceed about 100 characters.
    const session = await browser.start(`b-${run.id.replace(/[^a-f0-9]/g, "").slice(-16)}`);
    await noteBrowserSession(db, run.id, browser.kind, session);
    if (!(await moveBrowserRun(db, run.id, { status: "preparing" }))) return void (await discard(db, browser, run.id, session));
    return void (await queueBrowse(db, run.id));
  }
  if (!run.session) throw new BrowserError("The browser is gone.");
  if (run.status === "preparing") {
    if ((await browser.ready(run.session)) === "waiting") {
      if (Date.now() - run.createdAt.getTime() > PREPARE_MINUTES * 60_000) throw new BrowserError("The browser took too long to start.");
      return void (await queueBrowse(db, run.id, 4000));
    }
    if (await moveBrowserRun(db, run.id, { status: "working" })) await queueBrowse(db, run.id);
    return;
  }
  await step(db, run, new BrowserSession(browser, run.session));
}

/** Stopped in the moment its machine was being made: the cleanup may have run already and found nothing. */
async function discard(db: Db, browser: BrowserHost, id: string, session: string): Promise<void> {
  await browser.stop(session);
  await clearBrowserSession(db, id);
}

async function step(db: Db, run: BrowserRun, browser: BrowserSession): Promise<void> {
  const allowed = await takeAllowedStep(db, run.id);
  const past = await browserSteps(db, run.id);
  if (past.some((entry) => entry.status === "doing" && entry.id !== allowed?.id)) throw new BrowserError("The worker was interrupted in the middle of a step, so this was ended. Look at the last step before starting again.");
  if (past.some((entry) => entry.status === "waiting")) return;
  const page = past.length ? await browser.view() : null;

  if (allowed) {
    const now = elementOf(allowed.action, page);
    // The OK was for this one thing. If the page changed meanwhile, it is not used for whatever is there now.
    if (!same(now, allowed.element) || (allowed.url && page && hostOf(page.url) !== hostOf(allowed.url))) {
      await settleBrowserStep(db, allowed.id, { status: "refused", note: "The page changed before you answered, so this was not done." });
      return void (await queueBrowse(db, run.id));
    }
    if (page && ruleOnBrowse(allowed.action, now, { host: hostOf(page.url), typingAllowed: false }).verdict === "ask" && allowed.action.type === "type") await moveBrowserRun(db, run.id, { allowTyping: hostOf(page.url) });
    return perform(db, run, browser, allowed.id, allowed.action);
  }

  const n = (past.at(-1)?.n ?? 0) + 1;
  const stepsLeft = BROWSE_LIMITS.steps - n + 1;
  if (stepsLeft <= 0) return finishBrowserRun(db, run.id, { found: false, answer: `I did not find it in ${BROWSE_LIMITS.steps} steps.` });
  const ai = browseAi();
  const next = await nextBrowseStep(ai, {
    model: ai.model, goal: run.goal, part: run.part, stepsLeft, today: new Date().toISOString().slice(0, 10), page,
    past: past.map((entry) => ({ label: entry.label, outcome: entry.status === "done" ? `done${entry.note ? `, ${entry.note}` : ""}` : `${entry.status}${entry.note ? `: ${entry.note}` : ""}` })),
  });
  const { action } = next;
  const element = elementOf(action, page);
  const host = page ? hostOf(page.url) : "";
  const ruling = ruleOnBrowse(action, element, { host, typingAllowed: run.typingHosts.includes(host) });
  const again = action.type === "open" ? past.filter((entry) => entry.action.type === "open" && hostOf(entry.action.url) === hostOf(action.url) && entry.status === "done").length : 0;
  const common = { n, action, element, label: browseLabel(action, element), url: page?.url, title: page?.title, usage: next.usage };

  // Some sites show robots a closed door. Knocking again does not open it, and it uses up the steps.
  const refusal = ruling.verdict === "refuse" ? ruling.reason : again >= 3 ? `${hostOf((action as { url: string }).url)} was opened ${again} times already. Use another site, or finish with what you know.` : null;
  if (refusal) {
    if (await addBrowserStep(db, run, { ...common, status: "refused", note: refusal })) await queueBrowse(db, run.id);
    return;
  }
  if (ruling.verdict === "ask") {
    await db.tx(async (tx) => {
      // First the run: when it was stopped meanwhile, no question is left standing.
      if (!(await moveBrowserRun(tx, run.id, { status: "needs_ok" }))) return;
      await addBrowserStep(tx, run, { ...common, status: "waiting", question: ruling.question });
      await queueBrowse(tx, run.id, BROWSE_LIMITS.openMinutes * 60_000);
    });
    return;
  }
  const id = await addBrowserStep(db, run, { ...common, status: "doing" });
  if (!id) return; // another job is on it
  if (action.type === "done") {
    await settleBrowserStep(db, id, { status: "done", picture: await browser.picture() });
    return finishBrowserRun(db, run.id, { answer: action.answer, found: action.found });
  }
  await perform(db, run, browser, id, action);
}

async function perform(db: Db, run: BrowserRun, browser: BrowserSession, stepId: string, action: BrowseAction): Promise<void> {
  // Stopped since this job began: leave the page alone.
  if (!(await moveBrowserRun(db, run.id, { part: action.type === "scroll" ? Math.max(0, run.part + (action.direction === "down" ? 1 : -1)) : 0 }))) return;
  let problem: string | null = null;
  try {
    await browser.perform(action);
    await browser.settle();
  } catch (error) {
    if (!(error instanceof BrowserError) || error.gone) throw error;
    problem = error.message;
  }
  const after = await browser.view().catch(() => null);
  await settleBrowserStep(db, stepId, { status: problem ? "failed" : "done", note: problem ?? undefined, url: after?.url, title: after?.title, picture: await browser.picture() });
  await queueBrowse(db, run.id);
}

function elementOf(action: BrowserStep["action"], page: PageView | null): PageElement | null {
  return page && "ref" in action ? (page.elements[action.ref] ?? null) : null;
}
const same = (a: PageElement | null, b: PageElement | null) => a?.role === b?.role && a?.name === b?.name;

function readable(error: unknown): string {
  if (error instanceof BrowserError || error instanceof AssistantError) return error.message;
  const message = error instanceof Error ? error.message : "";
  if (/Model request failed \((401|403)\)/.test(message)) return "The AI service refused the request. Check the model key in the worker’s settings.";
  if (/Model request failed/.test(message)) return "The AI service returned an error. Try again in a moment.";
  if (/Model did not return JSON/.test(message) || (error instanceof Error && error.name === "ZodError")) return "The AI gave an answer that could not be used. Try again, perhaps in other words.";
  return "Something went wrong while browsing.";
}
