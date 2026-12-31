import { deleteCleanupPreset, getCleanupPreset, getDb, resumeCleanupPreset, saveCleanupPreset } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { presetFields, refused } from "../../schema";

const schema = z.union([
  z.object({ resume: z.literal(true) }).strict(),
  z
    .object({ name: presetFields.name, criteria: presetFields.criteria, action: presetFields.action, schedule: presetFields.schedule, scheduleCap: presetFields.scheduleCap, baselineScanId: presetFields.baselineScanId })
    .partial()
    .strict()
    .refine((value) => Object.keys(value).length > 0, "Nothing to change."),
]);

/**
 * Change a saved cleanup (any of its fields, including its schedule), or with
 * `{ resume: true }` let one that was held run on schedule again.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return refused(body.error);
  const db = getDb();
  const account = await requireAccount();
  const presetId = (await params).id;
  if (!(await getCleanupPreset(db, account.id, presetId))) return NextResponse.json({ error: "Saved cleanup not found" }, { status: 404 });
  if ("resume" in body.data) {
    const resumed = await resumeCleanupPreset(db, { accountId: account.id, presetId });
    return resumed ? NextResponse.json({ ok: true }) : refused("This cleanup is not on hold.", 409);
  }
  const result = await saveCleanupPreset(db, { accountId: account.id, presetId, values: body.data });
  return result.ok ? NextResponse.json({ ok: true, preset: await getCleanupPreset(db, account.id, presetId) }) : refused(result.error);
}

/** Delete a saved cleanup and its schedule. Runs it already made stay in the history and can still be undone. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const deleted = await deleteCleanupPreset(getDb(), { accountId: (await requireAccount()).id, presetId: (await params).id });
  return deleted ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Saved cleanup not found" }, { status: 404 });
}
