import { getDb, setTaskStatus } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody, statusField } from "../../shared";

const schema = z.strictObject({ status: statusField, skip: z.boolean().optional() });

/** Move a task: start it, finish it, open it again, or skip one date of a repeating task. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, schema);
  return body.ok ? answer(await setTaskStatus(getDb(), account.id, (await params).id, body.data.status, { skip: body.data.skip })) : body.response;
}
