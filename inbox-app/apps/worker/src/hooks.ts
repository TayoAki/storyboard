import type { Message, Plan } from "@app/core";
import type { Job, MailAccount } from "@app/db";
import type { Engine } from "./pipeline";

/**
 * Extension points so features can live in their own files instead of editing
 * pipeline.ts. A feature file calls onMessage / registerHandler at import time
 * and is listed in features/index.ts.
 */
export type MessageContext = {
  engine: Engine;
  account: MailAccount;
  message: Message;
  /** Null for outbound mail and when no rule matched. */
  decisionId: string | null;
  plan: Plan | null;
};
export type MessageHook = (ctx: MessageContext) => Promise<void>;
export type FeatureHandler = (engine: Engine, job: Job) => Promise<void>;

const messageHooks: { name: string; hook: MessageHook }[] = [];
const handlers: Record<string, FeatureHandler> = {};

/** Runs once for every message the first time it is processed, inbound or outbound. Must be idempotent. */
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
