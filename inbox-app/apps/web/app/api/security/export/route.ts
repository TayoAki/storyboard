import { makePersonalExport } from "@app/db";
import { NextResponse } from "next/server";
import { audit, bad, needsConfirmation, requirePerson } from "@/lib/security/person";

/** Everything the app holds about the person, as one JSON file. A POST, so that a link on another page cannot trigger it. */
export async function POST() {
  const person = await requirePerson();
  if (person instanceof NextResponse) return person;
  const unconfirmed = await needsConfirmation(person);
  if (unconfirmed) return unconfirmed;
  const made = await makePersonalExport(person.db, person.userId);
  if (!made) return bad("Nothing to export.", 404);
  await audit(person, "personal_export", { rows: made.record.rows });
  const day = made.record.createdAt.toISOString().slice(0, 10);
  return new NextResponse(made.text, { headers: { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="inbox-app-${day}.json"`, "cache-control": "no-store" } });
}
