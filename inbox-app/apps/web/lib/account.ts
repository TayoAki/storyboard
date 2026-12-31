import { findSession, getDb, mailAccountForToken, type AuthUser, type MailAccount, type SessionView } from "@app/db";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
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
 */

export class NotSignedInError extends Error {
  constructor() {
    super("Not signed in");
    this.name = "NotSignedInError";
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

/** The mailbox the signed-in person has selected (their default until they switch). Null when signed out or when they have no mailbox yet. */
export async function currentAccount(): Promise<MailAccount | null> {
  return mailAccountForToken(getDb(), await sessionToken());
}

export async function requireAccount(): Promise<MailAccount> {
  const account = await currentAccount();
  if (account) return account;
  if (!(await currentSession())) throw new NotSignedInError();
  throw new Error("No mailbox yet. Add one on the Mailboxes screen.");
}

/** A 401 for a route that wants to answer "not signed in" itself rather than throw. */
export const notSignedIn = () => NextResponse.json({ error: SIGN_IN }, { status: 401 });
