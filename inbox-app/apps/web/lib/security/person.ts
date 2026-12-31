import { currentAccount, currentSession, notSignedIn, devAccessDenied } from "@/lib/account";
import { freshness, getDb, recordAudit, type CodeCheck, type Db, type MailAccount, type SessionView } from "@app/db";
import { NextResponse } from "next/server";

export type Person = { db: Db; session: SessionView; userId: string };

/** The signed-in person of an API request, or the answer to give instead. These routes work without a mailbox. */
export async function requirePerson(): Promise<Person | NextResponse> {
  const denied = devAccessDenied();
  if (denied) return denied;
  const session = await currentSession();
  return session ? { db: getDb(), session, userId: session.user.id } : notSignedIn();
}

/** The same, with the mailbox the person is looking at. */
export async function requirePersonWithMailbox(): Promise<(Person & { account: MailAccount; owner: boolean }) | NextResponse> {
  const person = await requirePerson();
  if (person instanceof NextResponse) return person;
  const account = await currentAccount();
  if (!account) return NextResponse.json({ error: "Connect a mailbox first." }, { status: 409 });
  const [row] = await person.db.query<{ role: string }>("select role from mailbox_members where user_id = $1 and mailbox_id = $2", [person.userId, account.id]);
  return { ...person, account, owner: row?.role === "owner" };
}

export const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
export const NOT_OWNER = "Only an owner of this mailbox can do that.";

/** For sensitive actions: null when the person confirmed it is them within the last ten minutes. */
export async function needsConfirmation({ db, session, userId }: Person): Promise<NextResponse | null> {
  const fresh = await freshness(db, { userId, sessionId: session.id });
  if (fresh.fresh) return null;
  return NextResponse.json({ error: "Confirm that it is you first.", confirm: fresh.needs }, { status: 403 });
}

export const audit = (person: Person, kind: string, detail: Record<string, unknown> = {}) => recordAudit(person.db, { userId: person.userId, kind, detail });

/** The answer for a code that was not accepted. */
export function codeRefused(check: Exclude<CodeCheck, { ok: true }>): NextResponse {
  if (check.reason === "wrong") return bad(`That code is not right, or was used already. ${check.triesLeft === 1 ? "One try" : `${check.triesLeft} tries`} left.`);
  if (check.reason === "locked") return NextResponse.json({ error: "Too many wrong codes. Wait before you try again.", retryAt: check.retryAt.toISOString() }, { status: 429 });
  if (check.reason === "unreadable") return bad("This server cannot read your authenticator key any more, because its encryption key changed. Use a recovery code.", 503);
  return bad("Two-step sign-in is off.", 409);
}
