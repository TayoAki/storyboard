import { getAccountSettings, getDb, SETTINGS_LIMITS, SettingsError, updateAccountSettings } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

// Shape only. The limits themselves live in one place: updateAccountSettings in @app/db.
const patchSchema = z
  .object({
    displayName: z.string().nullable(),
    timezone: z.string(),
    confidenceThreshold: z.number(),
    classifyModel: z.string().nullable(),
    draftModel: z.string().nullable(),
    dailyTokenBudget: z.number().nullable(),
    autoMode: z.boolean(),
    autoModeConfidence: z.number(),
    autoModeDailyCap: z.number(),
  })
  .partial()
  .strict();

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  return NextResponse.json({ settings: await getAccountSettings(getDb(), account.id), limits: SETTINGS_LIMITS });
}

export async function PATCH(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Those settings could not be read. Reload the page and try again." }, { status: 400 });
  const account = await requireAccount();
  try {
    return NextResponse.json({ ok: true, settings: await updateAccountSettings(getDb(), account.id, parsed.data) });
  } catch (error) {
    if (error instanceof SettingsError) return NextResponse.json({ error: error.message, issues: error.issues }, { status: 400 });
    throw error;
  }
}
