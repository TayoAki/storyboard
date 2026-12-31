import { getDb, orderMailTabs } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readInput } from "../../_input";

/** Put all tabs in this order. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = await readInput(request, z.object({ ids: z.array(z.string().max(100)).max(50) }), "Say in which order the tabs go.");
  if ("refused" in input) return input.refused;
  return (await orderMailTabs(getDb(), (await requireAccount()).id, input.value.ids)) ? NextResponse.json({ ok: true }) : refuse(409, "Your tabs have changed. Reload the page.");
}
