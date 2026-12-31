import { blockDomain, syncBlockedDomains, unblockDomain } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { rulesDb } from "@/app/api/rules/shared";
import { audit, bad, requirePersonWithMailbox } from "@/lib/security/person";

const schema = z.object({ domain: z.string().trim().min(1).max(300) }).strict();

export async function POST(request: Request) {
  const person = await requirePersonWithMailbox();
  if (person instanceof NextResponse) return person;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return bad("Enter a domain such as shop.example.");
  const result = await blockDomain(await rulesDb(), person.account, parsed.data.domain);
  if (!result.ok) return bad(result.error);
  if (result.added) await audit(person, "domain_blocked", { domain: result.domain, mailbox: person.account.email });
  return NextResponse.json(result);
}

export async function DELETE(request: Request) {
  const person = await requirePersonWithMailbox();
  if (person instanceof NextResponse) return person;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return bad("Say which domain.");
  if (!(await unblockDomain(await rulesDb(), person.account.id, parsed.data.domain))) return bad("That domain is not on your list.", 404);
  await audit(person, "domain_unblocked", { domain: parsed.data.domain, mailbox: person.account.email });
  return NextResponse.json({ ok: true });
}

/** Put the rule behind the list back, after it was turned off or deleted on the Rules screen. */
export async function PUT() {
  const person = await requirePersonWithMailbox();
  if (person instanceof NextResponse) return person;
  await syncBlockedDomains(await rulesDb(), person.account.id);
  return NextResponse.json({ ok: true });
}
