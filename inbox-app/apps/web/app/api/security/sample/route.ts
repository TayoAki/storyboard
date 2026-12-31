import { fillSecuritySample } from "@app/db";
import { NextResponse } from "next/server";
import { bad, requirePersonWithMailbox } from "@/lib/security/person";

/** Sample records for the test mailbox, so these screens can be seen full. */
export async function POST() {
  const person = await requirePersonWithMailbox();
  if (person instanceof NextResponse) return person;
  if (person.account.provider !== "sandbox") return bad("Sample data is only for the test mailbox.", 403);
  return NextResponse.json({ ok: true, added: await fillSecuritySample(person.db, person.account) });
}
