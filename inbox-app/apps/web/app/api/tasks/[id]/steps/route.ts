import { changeSteps, getDb } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody } from "../../shared";

const id = z.string().max(100);
const schema = z.union([z.strictObject({ add: z.string().max(1000) }), z.strictObject({ id, done: z.boolean() }), z.strictObject({ remove: id })]);

/** Add, tick or remove one step. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, schema);
  return body.ok ? answer(await changeSteps(getDb(), account.id, (await params).id, body.data)) : body.response;
}
