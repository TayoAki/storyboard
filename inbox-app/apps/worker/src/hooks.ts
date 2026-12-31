import type { Message, Plan, PlannerDeps } from "@app/core";
import type { Job, MailAccount } from "@app/db";
import type { Engine } from "./pipeline";

/**
 * Extension points so features can live in their own files instead of editing
 * pipeline.ts. A feature file calls onMessage / registerHandler /
 * registerDraftContext at import time and is listed in features/index.ts.
 */
export type MessageContext = {
  engine: Engine;
  account: MailAccount;
  message: Message;
  /** Null for outbound mail and when no rule matched. */
  decisionId: string | null;
  plan: Plan | null;
  /** True when this run replaced an earlier "no rule matched" or "skipped" decision (see the `reprocess` job flag). */
  reprocessed?: boolean;
};
export type MessageHook = (ctx: MessageContext) => Promise<void>;
export type FeatureHandler = (engine: Engine, job: Job) => Promise<void>;

const messageHooks: { name: string; hook: MessageHook }[] = [];
const handlers: Record<string, FeatureHandler> = {};

/**
 * Runs once for every message the first time it is processed, inbound or
 * outbound, and once more each time the message is reprocessed (then
 * `reprocessed` is true). Must be idempotent.
 */
export function onMessage(name: string, hook: MessageHook): void {
  if (!messageHooks.some((entry) => entry.name === name)) messageHooks.push({ name, hook });
}

/** Add a job type the worker can run. */
export function registerHandler(type: string, handler: FeatureHandler): void {
  handlers[type] = handler;
}

export const featureHandlers = (): Record<string, FeatureHandler> => handlers;

/** A failing hook never blocks mail processing. */
export async function runMessageHooks(ctx: MessageContext): Promise<void> {
  for (const { name, hook } of messageHooks) {
    try {
      await hook(ctx);
    } catch (error) {
      console.error(`[hook:${name}]`, error instanceof Error ? error.message : error);
    }
  }
}

// ---- draft context ----------------------------------------------------------

export type DraftContextInput = { engine: Engine; account: MailAccount; message: Message };
/**
 * Returns guidance for the model that writes a reply draft (the user's
 * writing style, a saved snippet that fits), or nothing. The text must come
 * from the user's own settings or the app, never from the email: it is shown
 * to the model as trusted guidance, outside the untrusted email block.
 */
export type DraftContextProvider = (input: DraftContextInput) => Promise<string | null | undefined | void> | string | null | undefined | void;

/** Longest text one provider may add, and the longest combined text. Anything beyond is cut. */
export const DRAFT_CONTEXT_MAX_PER_PROVIDER = 2000;
export const DRAFT_CONTEXT_MAX_TOTAL = 6000;

const draftContextProviders: { name: string; fn: DraftContextProvider }[] = [];

/**
 * Register a source of extra guidance for reply drafts. Registering the same
 * name again replaces the earlier function; pass null to remove it. Providers
 * run in registration order, only when a draft is actually about to be
 * written, and never when the account is over its AI budget.
 */
export function registerDraftContext(name: string, fn: DraftContextProvider | null): void {
  const index = draftContextProviders.findIndex((entry) => entry.name === name);
  if (index >= 0) draftContextProviders.splice(index, 1);
  if (fn) draftContextProviders.push({ name, fn });
}

/**
 * The combined guidance for one message, or undefined when no provider has
 * anything to add. Each provider's text is trimmed, cut to its limit and put
 * under its name. A provider that throws is logged and skipped: it never
 * blocks drafting.
 */
export async function collectDraftContext(input: DraftContextInput): Promise<string | undefined> {
  const sections: string[] = [];
  for (const { name, fn } of draftContextProviders) {
    try {
      const text = (await fn(input))?.trim();
      if (text) sections.push(`[${name}]\n${text.slice(0, DRAFT_CONTEXT_MAX_PER_PROVIDER)}`);
    } catch (error) {
      console.error(`[draft-context:${name}]`, error instanceof Error ? error.message : error);
    }
  }
  const combined = sections.join("\n\n").slice(0, DRAFT_CONTEXT_MAX_TOTAL);
  return combined || undefined;
}

/**
 * Planner steps whose `draftReply` is given the registered draft context.
 * The context is collected lazily, at the moment a draft is written, so mail
 * that needs no draft costs nothing. A context passed in explicitly wins.
 */
export function withDraftContext(planner: PlannerDeps, input: Omit<DraftContextInput, "message">): PlannerDeps {
  return {
    classify: (message, candidates) => planner.classify(message, candidates),
    extractLead: (message) => planner.extractLead(message),
    draftReply: async (message, guidance, context) => planner.draftReply(message, guidance, context ?? (await collectDraftContext({ ...input, message }))),
  };
}
