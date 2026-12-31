import { getDb, handOver } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";
import { answer, readBody } from "../../../shared";

/** Give someone's open conversations to a colleague. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, z.object({ to: z.string().min(1).max(100) }), "Choose who takes over.");
  if (body.refused) return body.refused;
  const { actor } = await requireMember();
  return answer(await handOver(getDb(), actor, { from: (await params).id, to: body.data.to }));
}
