import { acceptTaskSuggestion, dismissTaskSuggestion, getDb } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody } from "../../shared";

/** Take a suggestion as it is, or turn it down. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, z.strictObject({ do: z.enum(["accept", "dismiss"]) }));
  if (!body.ok) return body.response;
  const { id } = await params;
  return answer(body.data.do === "accept" ? await acceptTaskSuggestion(getDb(), account.id, id) : await dismissTaskSuggestion(getDb(), account.id, id));
}
