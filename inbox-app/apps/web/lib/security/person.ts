import { may, type Need, refusal } from "@app/core";
import { currentMember, currentSession, notSignedIn, devAccessDenied, type MailboxMember } from "@/lib/account";
import { freshness, getDb, recordAudit, type CodeCheck, type Actor, type Db, type MailAccount, type SessionView } from "@app/db";
import { NextResponse } from "next/server";

export type Person = { db: Db; session: SessionView; userId: string };

/** The signed-in person of an API request, or the answer to give instead. These routes work without a mailbox. */
export async function requirePerson(): Promise<Person | NextResponse> {
  const denied = devAccessDenied();
  if (denied) return denied;
  const session = await currentSession();
  return session ? { db: getDb(), session, userId: session.user.id } : notSignedIn();
}

/** The same, with the mailbox the person is looking at. Their role was checked against the need of this address (lib/auth/access.ts). */
export async function requirePersonWithMailbox(): Promise<(Person & { account: MailAccount; actor: Actor }) | NextResponse> {
  const person = await requirePerson();
  if (person instanceof NextResponse) return person;
  const member: MailboxMember | null = await currentMember();
  if (!member) return NextResponse.json({ error: "Connect a mailbox first." }, { status: 409 });
  return { ...person, account: member.account, actor: member.actor };
}

export const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
/** For an address whose need depends on what it names: the refusal, or null. */
export const roleRefused = (actor: Actor | null, need: Need) => (may(actor, need) ? null : bad(refusal(actor, need), 403));

/** For sensitive actions: null when the person confirmed it is them within the last ten minutes. */
export async function needsConfirmation({ db, session, userId }: Person): Promise<NextResponse | null> {
  const fresh = await freshness(db, { userId, sessionId: session.id });
  if (fresh.fresh) return null;
  return NextResponse.json({ error: "Confirm that it is you first.", confirm: fresh.needs }, { status: 403 });
}

/**
 * The same for a route that has its caller already. It must not start over with
 * requirePerson: that forgets who is asking, and with it the checks of their
 * role further down.
 */
export async function confirmFirst(): Promise<NextResponse | null> {
  const session = await currentSession();
  return session ? needsConfirmation({ db: getDb(), session, userId: session.user.id }) : notSignedIn();
}

export const audit = (person: Person, kind: string, detail: Record<string, unknown> = {}) => recordAudit(person.db, { userId: person.userId, kind, detail });

/** The answer for a code that was not accepted. */
export function codeRefused(check: Exclude<CodeCheck, { ok: true }>): NextResponse {
  if (check.reason === "wrong") return bad(`That code is not right, or was used already. ${check.triesLeft === 1 ? "One try" : `${check.triesLeft} tries`} left.`);
  if (check.reason === "locked") return NextResponse.json({ error: "Too many wrong codes. Wait before you try again.", retryAt: check.retryAt.toISOString() }, { status: 429 });
  if (check.reason === "unreadable") return bad("This server cannot read your authenticator key any more, because its encryption key changed. Use a recovery code.", 503);
  return bad("Two-step sign-in is off.", 409);
}
