import { getDb, setLookups } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { missing, NOT_UNDERSTOOD, readBody, refused, answer, type Ctx } from "../../../tools/_lib";

const schema = z.object({ lookups: z.boolean() }).strict();

/** Whether the assistant may look things up in this app without asking each time. Names, pausing and removing are as for every connection (/api/tools/connections). */
export async function PATCH(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body) return refused(NOT_UNDERSTOOD);
  const done = await setLookups(getDb(), (await requireAccount()).id, (await params).id, body.lookups);
  return done.ok ? answer(done) : missing("connection");
}
