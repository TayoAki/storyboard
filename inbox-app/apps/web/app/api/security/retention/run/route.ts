import { isRetentionKind, previewRetention, RETENTION_DAYS, startRetentionRun } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { audit, bad, needsConfirmation, NOT_OWNER, requirePersonWithMailbox } from "@/lib/security/person";

const schema = z.object({
  kind: z.string().max(40), days: z.number().int().min(RETENTION_DAYS.min).max(RETENTION_DAYS.max),
  /** The count and the date the person was shown. */
  count: z.number().int().min(1), cutoff: z.string().datetime(),
}).strict();

/** Remove old records of one kind now. Refused when the count is no longer the one that was shown. */
export async function POST(request: Request) {
  const person = await requirePersonWithMailbox();
  if (person instanceof NextResponse) return person;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !isRetentionKind(parsed.data.kind)) return bad("Preview what would go first.");
  if (!person.owner) return bad(NOT_OWNER, 403);
  const unconfirmed = await needsConfirmation(person);
  if (unconfirmed) return unconfirmed;
  const { kind, days, count } = parsed.data;
  const cutoff = new Date(parsed.data.cutoff);
  // Counted again as of the moment of the preview. The preview's own cutoff can only be earlier than today's.
  const shownAt = new Date(Math.min(Date.now(), cutoff.getTime() + days * 86_400_000));
  const now = await previewRetention(person.db, person.account.id, kind, days, shownAt);
  if (now?.count !== count) return NextResponse.json({ error: "The records changed since you looked. Check the new count.", preview: await previewRetention(person.db, person.account.id, kind, days) }, { status: 409 });
  const runId = await startRetentionRun(person.db, person.account.id, { kind, days, cutoff: now.cutoff, trigger: "now", expected: count });
  if (!runId) return bad("A removal of these records is already under way.", 409);
  await audit(person, "retention_run", { kind, days, count, mailbox: person.account.email });
  return NextResponse.json({ ok: true, runId });
}
