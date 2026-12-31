import { createTemplate, getDb } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody, templateSchema } from "../shared";

/** Add an agenda template. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, templateSchema);
  if (!body.ok) return body.response;
  return answer(await createTemplate(getDb(), (await requireAccount()).id, body.data));
}
