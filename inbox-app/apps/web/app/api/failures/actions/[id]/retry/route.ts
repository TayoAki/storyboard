import { getDb, retryFailedAction } from "@app/db";
import { respond } from "@/components/activity/respond";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Run a failed reversible action again. Refuses anything that sends email: see ../resolve. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  return respond(await retryFailedAction(getDb(), account.id, (await params).id));
}
