import { getDb, getDefinition, setToolAllowed } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, missing, NOT_UNDERSTOOD, readBody, refused, type Ctx } from "../../_lib";

/** Allowing names the description that was on the screen, so a tool that changed in between is not allowed by accident. */
const schema = z.union([z.object({ allowed: z.literal(false) }).strict(), z.object({ allowed: z.literal(true), fingerprint: z.string().max(100) }).strict()]);

export async function PATCH(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body) return refused(NOT_UNDERSTOOD);
  const { id } = await params;
  const account = await requireAccount();
  if (!(await getDefinition(getDb(), account.id, id))) return missing("tool");
  return answer(await setToolAllowed(getDb(), account.id, id, body.allowed ? { fingerprint: body.fingerprint } : null));
}
