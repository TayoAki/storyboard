import { decideToolCall, getDb, getToolCall } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount, requireSession } from "@/lib/account";
import { answer, missing, NOT_UNDERSTOOD, readBody, refused, type Ctx } from "../../../_lib";

const schema = z.object({ decision: z.enum(["approve", "reject"]), digest: z.string().max(100) }).strict();

/** Approve or reject one call. `digest` stands for exactly what was on the screen: anything else is refused. */
export async function POST(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body) return refused(NOT_UNDERSTOOD);
  const { id } = await params;
  const account = await requireAccount();
  if (!(await getToolCall(getDb(), account.id, id))) return missing("call");
  const { user } = await requireSession();
  return answer(await decideToolCall(getDb(), account.id, id, { ...body, by: user.email }));
}
