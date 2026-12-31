import { getDb, getWebhook, sendWebhookTest } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, missing, type Ctx } from "../../../_lib";

export async function POST(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  const account = await requireAccount();
  if (!(await getWebhook(getDb(), account.id, id))) return missing("webhook");
  return answer(await sendWebhookTest(getDb(), account.id, id));
}
