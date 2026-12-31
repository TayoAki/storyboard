import { disableTwoStep, enableTwoStep, twoStepAvailable } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { audit, bad, codeRefused, needsConfirmation, requirePerson } from "@/lib/security/person";

const schema = z.object({ code: z.string().trim().min(1).max(20) }).strict();

/** Turn two-step sign-in on with a first code from the app. Answers with the recovery codes, this once. */
export async function POST(request: Request) {
  const person = await requirePerson();
  if (person instanceof NextResponse) return person;
  if (!twoStepAvailable()) return bad("This server has no encryption key, so two-step sign-in cannot be turned on.", 503);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return bad("Enter the six digits your app shows.");
  const unconfirmed = await needsConfirmation(person);
  if (unconfirmed) return unconfirmed;
  const result = await enableTwoStep(person.db, { userId: person.userId, sessionId: person.session.id, code: parsed.data.code });
  if (!result.ok) {
    if (result.reason === "expired") return bad("That key has expired. Reload the page for a new one.", 409);
    if (result.reason === "already_on") return bad("Two-step sign-in is on already.", 409);
    return codeRefused(result);
  }
  await audit(person, "two_step_on", { otherSessionsEnded: result.sessionsEnded });
  return NextResponse.json({ ok: true, recoveryCodes: result.recoveryCodes, sessionsEnded: result.sessionsEnded }, { headers: { "cache-control": "no-store" } });
}

export async function DELETE() {
  const person = await requirePerson();
  if (person instanceof NextResponse) return person;
  const unconfirmed = await needsConfirmation(person);
  if (unconfirmed) return unconfirmed;
  if (!(await disableTwoStep(person.db, { userId: person.userId, sessionId: person.session.id }))) return bad("Confirm that it is you first.", 403);
  await audit(person, "two_step_off");
  return NextResponse.json({ ok: true });
}
