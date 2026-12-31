import { getDb, setPictureSender } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readInput } from "../_input";

const schema = z.object({ email: z.string().trim().email().max(254), show: z.boolean() });

/** Show outside pictures from this sender without asking, or ask again. Only ever for a sender who was verified: see messages/[id]/frame. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = await readInput(request, schema, "Say which sender.");
  if ("refused" in input) return input.refused;
  await setPictureSender(getDb(), (await requireAccount()).id, input.value.email, input.value.show);
  return NextResponse.json({ ok: true });
}
