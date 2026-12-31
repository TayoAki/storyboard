import { AsyncLocalStorage } from "node:async_hooks";
import { may, refusal, type AccessPolicy, type Need } from "@app/core";

/**
 * Which person the current request is for, so a command deep in the database
 * layer can record it and check it again without every caller passing it on.
 *
 * The web app names the person when it looks up the mailbox (lib/account.ts);
 * the developer API names the person who made the key. In the worker nobody is
 * named: `currentActor()` is null and the app acts for itself.
 */
export type Actor = { userId: string; name: string; email: string; accountId: string; role: string; policy: AccessPolicy };

type Holder = { actor: Actor | null };
// One store per process, whichever bundle this file ends up in.
const globalForActor = globalThis as unknown as { __appActor?: AsyncLocalStorage<Holder> };
const storage = (globalForActor.__appActor ??= new AsyncLocalStorage<Holder>());

/**
 * Start a request with nobody named. Synchronous on purpose: called at the top
 * of a handler (devAccessDenied, requireAccount), it covers everything the
 * handler does afterwards, across its awaits.
 */
export function openActorScope(): void {
  storage.enterWith({ actor: null });
}
/** The same for a function run from outside a request (tests, the API frame). */
export const withActor = <T>(actor: Actor | null, fn: () => T): T => storage.run({ actor }, fn);

/** True inside a request. */
export const inActorScope = () => storage.getStore() !== undefined;
export function nameActor(actor: Actor): void {
  const holder = storage.getStore();
  if (holder) holder.actor = actor;
}
export const currentActor = (): Actor | null => storage.getStore()?.actor ?? null;

/**
 * The last check before something is queued: why the person this request is
 * for may not do it in this mailbox, in plain words, or null when they may
 * (or when the app is acting for itself).
 */
export function actorProblem(accountId: string, need: Need): string | null {
  const actor = currentActor();
  if (!actor) return null;
  if (actor.accountId !== accountId) return "That mailbox was not found.";
  return may(actor, need) ? null : refusal(actor, need);
}
