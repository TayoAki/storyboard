import { requestClosure } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { clearSessionCookie } from "@/lib/auth/session";
import { audit, bad, needsConfirmation, requirePerson } from "@/lib/security/person";
import { CLOSING_PATH } from "@/lib/security/sign-in";

const schema = z.object({ confirm: z.string().max(300) }).strict();

/** Ask for the account to be deleted. Everything stops now; the deletion follows after the waiting period. */
export async function POST(request: Request) {
  const person = await requirePerson();
  if (person instanceof NextResponse) return person;
  const { email } = person.session.user;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || parsed.data.confirm.trim().toLowerCase() !== email.toLowerCase()) return bad(`Type ${email} to confirm.`);
  const unconfirmed = await needsConfirmation(person);
  if (unconfirmed) return unconfirmed;
  const result = await requestClosure(person.db, person.userId);
  if (!result.ok) {
    if (result.reason === "already") return bad("This account is being closed already.", 409);
    return NextResponse.json({ error: `You own ${result.mailboxes.map((mailbox) => `${mailbox.email}, which ${mailbox.others === 1 ? "one other person uses" : `${mailbox.others} other people use`}`).join("; ")}. Hand it over or remove it first.`, mailboxes: result.mailboxes }, { status: 409 });
  }
  await audit(person, "closure_requested", { deleteAfter: result.deleteAfter.toISOString(), ...result.stopped });
  const response = NextResponse.json({ ok: true, next: CLOSING_PATH, deleteAfter: result.deleteAfter.toISOString() });
  clearSessionCookie(response);
  return response;
}
