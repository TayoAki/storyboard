import { getDb, getWebhookDelivery, resendDelivery } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, missing, type Ctx } from "../../../../_lib";

/** Send a finished delivery again, with the same id. */
export async function POST(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  const account = await requireAccount();
  if (!(await getWebhookDelivery(getDb(), account.id, id))) return missing("delivery");
  return answer(await resendDelivery(getDb(), account.id, id));
}
