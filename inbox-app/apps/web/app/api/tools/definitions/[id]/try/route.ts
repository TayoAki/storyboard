import { getDb, getDefinition, prepareTry } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, missing, NOT_UNDERSTOOD, readBody, refused, type Ctx } from "../../../_lib";

const schema = z.object({ values: z.record(z.string().max(64), z.string().max(20_000)).refine((values) => Object.keys(values).length <= 60) }).strict();

/** Write down a call to try by hand. It is sent only after the person has read it on the next screen and approved it. */
export async function POST(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body) return refused(NOT_UNDERSTOOD);
  const { id } = await params;
  const account = await requireAccount();
  if (!(await getDefinition(getDb(), account.id, id))) return missing("tool");
  return answer(await prepareTry(getDb(), account.id, id, body.values));
}
