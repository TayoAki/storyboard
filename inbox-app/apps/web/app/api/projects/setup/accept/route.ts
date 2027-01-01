import { acceptProposal, getDb } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody } from "../../../tasks/shared";

const schema = z.strictObject({
  runId: z.string().max(100), auto: z.boolean(),
  projects: z.array(z.strictObject({ name: z.string().max(300), about: z.string().max(1000), threadIds: z.array(z.string().max(300)).max(200) })).min(1).max(20),
});
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, schema);
  return body.ok ? answer(await acceptProposal(getDb(), account.id, body.data.runId, body.data.projects, body.data.auto)) : body.response;
}
