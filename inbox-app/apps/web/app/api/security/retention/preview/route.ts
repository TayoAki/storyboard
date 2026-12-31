import { previewRetention, RETENTION_DAYS } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { bad, requirePersonWithMailbox } from "@/lib/security/person";

const schema = z.object({ kind: z.string().max(40), days: z.number().int().min(RETENTION_DAYS.min).max(RETENTION_DAYS.max) }).strict();

/** Exactly what would go, counted by the same condition the removal uses. Changes nothing. */
export async function POST(request: Request) {
  const person = await requirePersonWithMailbox();
  if (person instanceof NextResponse) return person;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  const preview = parsed.success ? await previewRetention(person.db, person.account.id, parsed.data.kind, parsed.data.days) : null;
  return preview ? NextResponse.json({ preview }) : bad(`Choose a kind of record and a time between ${RETENTION_DAYS.min} days and ten years.`);
}
