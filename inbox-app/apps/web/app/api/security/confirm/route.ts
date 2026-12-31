import { confirmWithCode } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { audit, bad, codeRefused, requirePerson } from "@/lib/security/person";

const schema = z.object({ code: z.string().trim().min(1).max(60) }).strict();

/** Someone signed in proves again that it is them, with a code, before a sensitive action. */
export async function POST(request: Request) {
  const person = await requirePerson();
  if (person instanceof NextResponse) return person;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return bad("Enter the code from your app, or a recovery code.");
  const check = await confirmWithCode(person.db, { userId: person.userId, sessionId: person.session.id, code: parsed.data.code });
  if (!check.ok) return codeRefused(check);
  await audit(person, "confirmed", { with: check.via });
  return NextResponse.json({ ok: true, recoveryLeft: check.via === "recovery" ? check.recoveryLeft : null });
}
