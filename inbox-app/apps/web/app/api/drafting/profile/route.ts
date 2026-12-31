import { getDb, getWritingProfile, saveWritingProfile } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { profileSchema, readBody } from "../shared";

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ profile: await getWritingProfile(getDb(), (await requireAccount()).id) });
}

/** Save the writing profile. Fields left out keep their value; an empty text clears that field. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, profileSchema);
  if (body.error) return body.error;
  const patch = Object.fromEntries(Object.entries(body.data).filter(([, value]) => value !== undefined));
  return NextResponse.json({ profile: await saveWritingProfile(getDb(), (await requireAccount()).id, patch) });
}
