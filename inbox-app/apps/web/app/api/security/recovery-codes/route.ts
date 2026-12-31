import { renewRecoveryCodes } from "@app/db";
import { NextResponse } from "next/server";
import { audit, bad, needsConfirmation, requirePerson } from "@/lib/security/person";

/** A new set of recovery codes, shown once. The old ones stop working. */
export async function POST() {
  const person = await requirePerson();
  if (person instanceof NextResponse) return person;
  const unconfirmed = await needsConfirmation(person);
  if (unconfirmed) return unconfirmed;
  const recoveryCodes = await renewRecoveryCodes(person.db, { userId: person.userId, sessionId: person.session.id });
  if (!recoveryCodes) return bad("Two-step sign-in is off, so there are no recovery codes.", 409);
  await audit(person, "recovery_codes_renewed");
  return NextResponse.json({ ok: true, recoveryCodes }, { headers: { "cache-control": "no-store" } });
}
