import { AsyncLocalStorage } from "node:async_hooks";
import { withActor } from "@app/db";
import type { RouteNeed } from "./access";

/**
 * How code outside a real request says who is calling. A Next request carries
 * the session cookie; a route handler called directly (the tests in
 * apps/web/test, through `call()`) has no cookie jar, so the caller runs the
 * handler inside `runAs(token, ...)` instead. Nothing in the app itself calls
 * `runAs`: in a served request the store is always empty and the cookie is read.
 */
export type Caller = {
  /** The session token presented, or null for "not signed in". */
  token: string | null;
  /** What the request does, as the proxy would have worked out. Default: "act", so a forgotten one is not open to a viewer. */
  need?: RouteNeed;
};

const storage = new AsyncLocalStorage<Caller>();

export function runAs<T>(token: string | null, fn: () => T, need?: RouteNeed): T {
  return storage.run({ token, need }, () => withActor(null, fn));
}

export function callerOverride(): Caller | undefined {
  return storage.getStore();
}
