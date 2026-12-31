import { blockAddress, getDb, SenderLimitError } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readInput } from "../_input";

/** Block an address. Unblocking goes through /api/senders/actions, which owns the list. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = await readInput(request, z.object({ email: z.string().max(300) }), "Enter a full email address.");
  if ("refused" in input) return input.refused;
  try {
    const result = await blockAddress(getDb(), (await requireAccount()).id, input.value.email);
    return result.ok ? NextResponse.json({ ok: true }) : refuse(400, result.error);
  } catch (error) {
    if (error instanceof SenderLimitError) return refuse(409, error.message);
    throw error;
  }
}
