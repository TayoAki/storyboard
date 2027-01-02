import { getDb } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";
import { useModel } from "@/lib/voice/allowed";
import { SAY_LIMIT, speak } from "@/lib/voice/model";
import { readInput } from "../../mail/_input";

export const dynamic = "force-dynamic";
const schema = z.object({ text: z.string().trim().min(1).max(SAY_LIMIT) }).strict();

/** A sentence or two of an answer in, the same as sound out. Neither is kept. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const member = await requireMember();
  const input = await readInput(request, schema, "That could not be read.");
  if ("refused" in input) return input.refused;
  return useModel(getDb(), member, "say", 0, async () => {
    const { sound, used } = await speak({ text: input.value.text, signal: request.signal });
    return { used, answer: new NextResponse(sound, { headers: { "content-type": "audio/mpeg", "cache-control": "no-store", "x-content-type-options": "nosniff" } }) };
  });
}
