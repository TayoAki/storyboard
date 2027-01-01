import { SETUP_ROLE_IDS } from "@app/core";
import { getDb, getOnboarding, ONBOARDING_STEPS, saveOnboarding } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const patchSchema = z
  .object({
    step: z.enum(ONBOARDING_STEPS),
    role: z.enum(SETUP_ROLE_IDS).nullable(),
    completed: z.boolean(),
    skipped: z.boolean(),
  })
  .partial()
  .strict();

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  return NextResponse.json({ progress: await getOnboarding(getDb(), account.id) });
}

export async function PATCH(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Unknown setup step" }, { status: 400 });
  const account = await requireAccount();
  return NextResponse.json({ ok: true, progress: await saveOnboarding(getDb(), account.id, parsed.data) });
}
