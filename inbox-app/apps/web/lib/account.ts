import { findSession, getDb, inActorScope, memberForToken, nameActor, openActorScope, type Actor, type AuthUser, type MailAccount, type SessionView } from "@app/db";
import { cookies, headers } from "next/headers";
import { NextResponse } from "next/server";
import { accessProblem, NEED_HEADER, type RouteNeed } from "./auth/access";
import { callerOverride } from "./auth/context";
import { sessionCookieName } from "./auth/policy";

/**
 * Who is calling, and which mailbox they are looking at.
 *
 * Every request passes proxy.ts first, which refuses anything without a live
 * session (401 for /api, a redirect to /login for pages) before a route or page
 * runs. The functions here check again against the database on every call, so
 * what a route can read never depends on the proxy alone: `currentAccount()`
 * and `requireAccount()` return only a mailbox the signed-in person is a member
 * of, and another person's mailbox is simply not there.
 *
 * What a person may do in a mailbox they share depends on their role. A route
 * does not have to know about that: proxy.ts looks up what the address does
 * (lib/auth/access.ts) and refuses before the route runs, and the functions
 * here check the same need again on the mailbox the route is really given.
 */

export class NotSignedInError extends Error {
  constructor() {
    super("Not signed in");
    this.name = "NotSignedInError";
  }
}

/** The person is in this mailbox, but their role does not allow what the request does. The proxy normally answers 403 before this can happen. */
export class NotAllowedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotAllowedError";
  }
}

const SIGN_IN = "Sign in to continue.";

/** The session token of this request: the cookie, or the caller named by `runAs` when a handler is called directly. */
async function sessionToken(): Promise<string | null> {
  const override = callerOverride();
  if (override) return override.token;
  try {
    return (await cookies()).get(sessionCookieName())?.value ?? null;
  } catch {
    return null; // not inside a request: nobody is signed in
  }
}

/** What this request does, as the proxy worked out. A request that did not come through the proxy is refused. */
async function requestNeed(): Promise<RouteNeed> {
  const override = callerOverride();
  if (override) return override.need ?? "act";
  const need = (await headers()).get(NEED_HEADER);
  if (!need) throw new NotAllowedError("This request did not pass the sign-in check.");
  return need as RouteNeed;
}

/**
 * Call first in every API route: `const denied = devAccessDenied(); if (denied) return denied;`.
 * It answers 401 when the caller is known not to be signed in. (The name is
 * from before sign-in existed and is kept so every route keeps working.)
 *
 * It cannot look anything up, because it does not wait: in a served request
 * the session has already been verified by proxy.ts, and `requireAccount()`
 * verifies it once more. When a handler is called directly, it refuses a
 * caller that presented no session.
 */
export function devAccessDenied(): NextResponse | null {
  // From here on, what the handler queues is recorded under the person's name (packages/db/src/actor.ts).
  openActorScope();
  const override = callerOverride();
  if (override && !override.token) return NextResponse.json({ error: SIGN_IN }, { status: 401 });
  return null;
}

/** The live session of this request with its user, or null when signed out. */
export async function currentSession(): Promise<SessionView | null> {
  return findSession(getDb(), await sessionToken());
}

export async function currentUser(): Promise<AuthUser | null> {
  return (await currentSession())?.user ?? null;
}

/** For routes about the person rather than a mailbox (sessions, the list of mailboxes). Throws NotSignedInError when signed out. */
export async function requireSession(): Promise<SessionView> {
  const session = await currentSession();
  if (!session) throw new NotSignedInError();
  return session;
}

export type MailboxMember = { user: AuthUser; account: MailAccount; actor: Actor };

/**
 * The person, the mailbox they have selected (their default until they switch)
 * and their role in it. Null when signed out or without a mailbox. Throws
 * NotAllowedError when their role does not allow what this request does.
 */
export async function currentMember(): Promise<MailboxMember | null> {
  if (!inActorScope()) openActorScope();
  const member = await memberForToken(getDb(), await sessionToken());
  if (!member) return null;
  const problem = accessProblem(member.actor, await requestNeed());
  if (problem) throw new NotAllowedError(problem);
  nameActor(member.actor);
  return member;
}
export async function requireMember(): Promise<MailboxMember> {
  const member = await currentMember();
  if (member) return member;
  if (!(await currentSession())) throw new NotSignedInError();
  throw new Error("No mailbox yet. Add one on the Mailboxes screen.");
}

/** The mailbox the signed-in person has selected. Null when signed out or when they have no mailbox yet. */
export function currentAccount(): Promise<MailAccount | null> {
  if (!inActorScope()) openActorScope();
  return currentMember().then((member) => member?.account ?? null);
}

export function requireAccount(): Promise<MailAccount> {
  if (!inActorScope()) openActorScope();
  return requireMember().then((member) => member.account);
}

/** A 401 for a route that wants to answer "not signed in" itself rather than throw. */
export const notSignedIn = () => NextResponse.json({ error: SIGN_IN }, { status: 401 });
