import { DIGEST_SECTIONS, isValidTimeZone } from "@app/core";
import { getDb, getDigestSettings, saveDigestSettings, upcomingDigest } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

// There is no recipient here on purpose: the digest only ever goes to the account's own address.
const schema = z.object({
  enabled: z.boolean(),
  sendTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time like 08:00."),
  timezone: z.string().max(100).refine(isValidTimeZone, "Choose a time zone from the list."),
  sections: z.array(z.enum(DIGEST_SECTIONS)).min(1, "Choose at least one section."),
  sendWhenEmpty: z.boolean(),
});

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const db = getDb();
  return NextResponse.json({ settings: await getDigestSettings(db, account.id), next: await upcomingDigest(db, account.id), recipient: account.email });
}

/** Save the settings and move the scheduled digest to match. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message ?? "Invalid settings" }, { status: 400 });
  const account = await requireAccount();
  const next = await saveDigestSettings(getDb(), account.id, body.data);
  return NextResponse.json({ ok: true, next });
}
