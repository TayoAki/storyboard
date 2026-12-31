import { isRetentionKind, previewRetention, RETENTION_DAYS, saveRetention } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { audit, bad, needsConfirmation, NOT_OWNER, requirePersonWithMailbox } from "@/lib/security/person";

const schema = z.object({ kind: z.string().max(40), enabled: z.boolean(), days: z.number().int().min(RETENTION_DAYS.min).max(RETENTION_DAYS.max) }).strict();

/** Choose how long one kind of record is kept. Turning it on, or shortening it, asks who you are: the daily job deletes by it. */
export async function PUT(request: Request) {
  const person = await requirePersonWithMailbox();
  if (person instanceof NextResponse) return person;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !isRetentionKind(parsed.data.kind)) return bad(`Choose a kind of record and a time between ${RETENTION_DAYS.min} days and ten years.`);
  if (!person.owner) return bad(NOT_OWNER, 403);
  if (parsed.data.enabled) {
    const unconfirmed = await needsConfirmation(person);
    if (unconfirmed) return unconfirmed;
  }
  await saveRetention(person.db, person.account.id, parsed.data);
  await audit(person, "retention_changed", { ...parsed.data, mailbox: person.account.email });
  return NextResponse.json({ ok: true, preview: await previewRetention(person.db, person.account.id, parsed.data.kind, parsed.data.days) });
}
