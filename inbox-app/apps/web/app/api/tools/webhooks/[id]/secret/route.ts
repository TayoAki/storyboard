import { getDb, getWebhook, rotateWebhookSecret } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, missing, type Ctx } from "../../../_lib";

/** A new signing key, shown once. The earlier one keeps signing beside it for a day. */
export async function POST(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  const account = await requireAccount();
  if (!(await getWebhook(getDb(), account.id, id))) return missing("webhook");
  return answer(await rotateWebhookSecret(getDb(), account.id, id));
}
