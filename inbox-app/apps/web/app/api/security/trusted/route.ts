import { removeColdAllowed, syncBlockedDomains, trustSender } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { rulesDb } from "@/app/api/rules/shared";
import { bad, requirePersonWithMailbox } from "@/lib/security/person";

const addSchema = z.object({ email: z.string().trim().toLowerCase().email().max(254) }).strict();
const removeSchema = z.object({ id: z.string().min(1).max(100) }).strict();

export async function POST(request: Request) {
  const person = await requirePersonWithMailbox();
  if (person instanceof NextResponse) return person;
  const parsed = addSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return bad("Enter an email address.");
  return NextResponse.json({ ok: true, added: await trustSender(await rulesDb(), person.account.id, parsed.data.email) });
}

export async function DELETE(request: Request) {
  const person = await requirePersonWithMailbox();
  if (person instanceof NextResponse) return person;
  const parsed = removeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return bad("Say which address.");
  if (!(await removeColdAllowed(person.db, person.account.id, parsed.data.id))) return bad("That address is not on your list.", 404);
  await syncBlockedDomains(await rulesDb(), person.account.id);
  return NextResponse.json({ ok: true });
}
