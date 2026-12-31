import { acknowledgeSignIn, listSignIns, revokeSession } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { audit, bad, requirePerson } from "@/lib/security/person";

const schema = z.object({ mine: z.boolean() }).strict();

/** Answer a new-device notice: "that was me", or "not me", which also signs that device out. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const person = await requirePerson();
  if (person instanceof NextResponse) return person;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return bad("Say whether it was you.");
  const { id } = await context.params;
  if (!(await acknowledgeSignIn(person.db, person.userId, id))) return bad("That sign-in was not found.", 404);
  if (parsed.data.mine) return NextResponse.json({ ok: true, ended: false });
  const entry = (await listSignIns(person.db, person.userId, { limit: 500, offset: 0 })).rows.find((row) => row.id === id);
  const ended = Boolean(entry?.sessionId && entry.sessionId !== person.session.id && (await revokeSession(person.db, { userId: person.userId, sessionId: entry.sessionId })));
  // The browser is forgotten too, so the next sign-in from it is pointed out again.
  if (entry) await person.db.query("delete from known_devices where user_id = $1 and user_agent is not distinct from $2 and first_seen_at between $3::timestamptz - interval '1 minute' and $3::timestamptz + interval '1 minute'", [person.userId, entry.userAgent, entry.at]);
  await audit(person, "device_not_mine", { sessionEnded: ended });
  return NextResponse.json({ ok: true, ended });
}
