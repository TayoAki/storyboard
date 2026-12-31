import { aiConfigFromEnv, describeWritingStyle, styleSamples, type LlmConfig } from "@app/ai";
import {
  formatFactsContext, formatProfileContext, formatRepliesContext, profileHasContent, selectDraftContext, STYLE_READING, type Message, type ModelUsage,
} from "@app/core";
import {
  draftingOverBudget, finishPlaygroundRun, finishStyleRun, getAccount, loadDraftingLibrary, loadEngineSettings, loadPendingPlaygroundRun, PLAYGROUND_JOB,
  recordDraftContext, STYLE_JOB, type Supplied, type SuppliedItem,
} from "@app/db";
import { readOnly } from "@app/mail";
import { collectDraftContext, onMessage, registerDraftContext, registerHandler, type DraftContextInput } from "../hooks";
import { accountEngine } from "../pipeline";

/**
 * Drafts in the user's voice.
 *
 * Three draft-context sections come from here: the writing profile, the saved
 * replies that fit the email, and the facts that fit it. All three are the
 * user's own settings. The email is read only to choose which replies and
 * facts are relevant (keyword overlap, no model): no text from the email is
 * placed in the context.
 *
 * Nothing in this file writes to a mailbox or sends anything.
 */

type Prepared = { profile: string | null; replies: string | null; facts: string | null; supplied: Supplied };

// One library read and one selection per message, shared by the three sections
// and by the hook that records what was supplied. Keyed by the message object,
// so entries disappear with it.
const prepared = new WeakMap<Message, Promise<Prepared | null>>();
// Messages drafted "without my profile" in the playground.
const withoutProfile = new WeakSet<Message>();

async function prepare({ engine, account, message }: DraftContextInput): Promise<Prepared | null> {
  const library = await loadDraftingLibrary(engine.db, account.id);
  if (!library.profile.enabled) return null;
  const selection = selectDraftContext({ subject: message.subject, bodyText: message.bodyText }, library, library.profile);
  const profile = formatProfileContext(library.profile, { hasLibrary: library.replies.length + library.facts.length > 0 });
  const item = (kind: "reply" | "fact") => (entry: { item: { id: string; title: string; onlyIfAsked?: boolean }; matched: string[] }): SuppliedItem => ({
    kind, id: entry.item.id, title: entry.item.title, matched: entry.matched, ...(entry.item.onlyIfAsked ? { onlyIfAsked: true } : {}),
  });
  return {
    profile,
    replies: formatRepliesContext(selection.replies),
    facts: formatFactsContext(selection.facts),
    supplied: { profile: profileHasContent(library.profile), replies: selection.replies.map(item("reply")), facts: selection.facts.map(item("fact")) },
  };
}

function prepareOnce(input: DraftContextInput): Promise<Prepared | null> {
  if (withoutProfile.has(input.message)) return Promise.resolve(null);
  let promise = prepared.get(input.message);
  if (!promise) {
    promise = prepare(input);
    prepared.set(input.message, promise);
  }
  return promise;
}

registerDraftContext("writing-profile", async (input) => (await prepareOnce(input))?.profile);
registerDraftContext("saved-replies", async (input) => (await prepareOnce(input))?.replies);
registerDraftContext("facts", async (input) => (await prepareOnce(input))?.facts);

const suppliedAnything = (supplied: Supplied) => supplied.profile || supplied.replies.length > 0 || supplied.facts.length > 0;

// Once a rule's reply draft is recorded, note which saved replies and facts it
// was given. Dry runs never get here, so usage counts only count real drafts.
onMessage("drafting", async ({ engine, account, message, decisionId, plan }) => {
  if (!decisionId || !plan?.matched || !plan.actions.some((action) => action.type === "draft_reply" && !action.dropped)) return;
  const result = await prepared.get(message)?.catch(() => null);
  if (!result || !suppliedAnything(result.supplied)) return;
  await recordDraftContext(engine.db, { accountId: account.id, decisionId, supplied: result.supplied });
});

/** A sentence the user can act on. Details stay in the worker log. */
function readable(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  console.error("[drafting]", message);
  if (/Daily AI budget reached/.test(message)) return "Today's AI budget is used up. Try again tomorrow, or raise the budget in Settings.";
  const status = /Model request failed \((\d+)\)/.exec(message)?.[1];
  if (status === "401" || status === "403") return "The AI service refused the request. Check the model key in the worker's settings.";
  if (status === "429") return "The AI service is busy or over its limit. Wait a moment and try again.";
  if (status) return `The AI service returned an error (${status}). Try again in a moment.`;
  return "The draft could not be written. Try again in a moment.";
}

const addUsage = (a: ModelUsage | undefined, b: ModelUsage | undefined): ModelUsage | undefined =>
  !a ? b : !b ? a : { model: b.model, tokensIn: a.tokensIn + b.tokensIn, tokensOut: a.tokensOut + b.tokensOut };

// "Try a draft": the reply the app would write for a pasted email, with the
// user's profile and without it. Uses the same context collection and the
// same model step as a rule's draft. Nothing is saved to a mailbox.
registerHandler(PLAYGROUND_JOB, async (engine, job) => {
  const runId = String(job.payload.runId);
  const run = await loadPendingPlaygroundRun(engine.db, runId);
  if (!run) return;
  try {
    const account = await getAccount(engine.db, run.accountId);
    if (!account) throw new Error("Account not found");
    if (await draftingOverBudget(engine.db, account.id)) throw new Error("Daily AI budget reached");
    const { planner } = await accountEngine(engine, account.id);
    const message: Message = {
      id: `playground_${runId}`, threadId: `playground_${runId}`, from: { name: run.email.fromName ?? undefined, email: run.email.fromEmail }, to: [account.email],
      subject: run.email.subject, bodyText: run.email.body, receivedAt: new Date(), isOutbound: false, authPass: true,
    };
    const context = await collectDraftContext({ engine, account, message });
    const mine = (await prepared.get(message)?.catch(() => null)) ?? null;
    const plain: Message = { ...message };
    withoutProfile.add(plain);
    const plainContext = await collectDraftContext({ engine, account, message: plain });
    const guidance = run.guidance ?? undefined;

    const without = await planner.draftReply(plain, guidance, plainContext);
    // With nothing set up the two drafts would be the same call: make it once.
    const withMine = context === plainContext ? without : await planner.draftReply(message, guidance, context);
    await finishPlaygroundRun(engine.db, runId, {
      withProfile: withMine.body, withoutProfile: without.body,
      supplied: mine?.supplied ?? { profile: false, replies: [], facts: [] },
      contextChars: (context?.length ?? 0) - (plainContext?.length ?? 0),
      usage: withMine === without ? without.usage : addUsage(without.usage, withMine.usage),
    });
  } catch (error) {
    await finishPlaygroundRun(engine.db, runId, { error: readable(error) });
  }
});

// ---- learn my style ----------------------------------------------------------

const STYLE_THREADS_READ = STYLE_READING.threads;
const STYLE_MIN_SAMPLES = STYLE_READING.minEmails;

type StyleAi = LlmConfig & { model?: string };
let styleOverride: StyleAi | null = null;
/** Tests point style learning at a stubbed endpoint. Pass null to go back to the environment. */
export function configureStyleLearning(config: StyleAi | null): void {
  styleOverride = config;
}

// Reads the user's recent sent mail through the read-only reader, sends short
// excerpts of what they wrote to the model once, and stores only the
// description that comes back. The user must accept it before it is used.
registerHandler(STYLE_JOB, async (engine, job) => {
  const runId = String(job.payload.runId);
  const { db } = engine;
  const [run] = await db.query<{ mail_account_id: string }>("select mail_account_id from style_learning_runs where id = $1 and status = 'working'", [runId]);
  if (!run) return;
  let emailsRead = 0;
  try {
    const account = await getAccount(db, run.mail_account_id);
    if (!account) throw new Error("Account not found");
    const env = aiConfigFromEnv();
    const settings = await loadEngineSettings(db, account.id, engine.deploymentModels ?? { classifyModel: env.classifyModel, draftModel: env.draftModel });
    if (await draftingOverBudget(db, account.id)) throw new Error("Daily AI budget reached");

    const reader = readOnly(engine.providerFor(account));
    const { threads } = await reader.listThreads({ view: "sent", limit: STYLE_THREADS_READ });
    const bodies: string[] = [];
    for (const thread of threads) {
      const detail = await reader.getThread(thread.threadId);
      // Newest first, and only what the owner wrote.
      for (const message of [...detail.messages].reverse()) if (message.isOutbound) bodies.push(message.bodyText);
      if (bodies.length >= STYLE_THREADS_READ) break;
    }
    emailsRead = bodies.length;
    const samples = styleSamples(bodies);
    if (samples.length < STYLE_MIN_SAMPLES) {
      await finishStyleRun(db, runId, {
        emailsRead,
        error: `There is not enough sent mail to learn from yet: ${samples.length === 0 ? "none" : `only ${samples.length}`} of your recent sent emails had text you wrote. Try again after you have sent a few more, or describe your style yourself under “About you”.`,
      });
      return;
    }
    const ai = styleOverride ?? { baseUrl: env.baseUrl, apiKey: env.apiKey };
    const result = await describeWritingStyle({ ...ai, model: ai.model ?? settings.draftModel }, samples);
    await finishStyleRun(db, runId, {
      description: result.description, emailsRead, charsSent: samples.reduce((sum, sample) => sum + sample.length, 0), usage: result.usage,
    });
  } catch (error) {
    await finishStyleRun(db, runId, { error: readable(error).replace("The draft could not be written.", "Your sent mail could not be read."), emailsRead });
  }
});
