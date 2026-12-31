import { getDb, listCleanupPresets, saveCleanupPreset } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { presetFields, refused } from "../schema";

/** The account's saved cleanups. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ presets: await listCleanupPresets(getDb(), (await requireAccount()).id) });
}

const schema = z
  .object({ name: presetFields.name, criteria: presetFields.criteria, action: presetFields.action, schedule: presetFields.schedule.optional(), scheduleCap: presetFields.scheduleCap.optional(), baselineScanId: presetFields.baselineScanId.optional() })
  .strict();

/** Save criteria and an action under a name. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return refused(body.error);
  const result = await saveCleanupPreset(getDb(), { accountId: (await requireAccount()).id, values: body.data });
  return result.ok ? NextResponse.json({ ok: true, presetId: result.presetId }) : refused(result.error);
}
