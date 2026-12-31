import { fillMailClientSamples, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Sandbox accounts only: examples for the mail client's own screens. Rules do not run on the emails, and nothing is sent. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const result = await fillMailClientSamples(getDb(), await requireAccount());
  return result.ok ? NextResponse.json(result) : refuse(403, result.error);
}
