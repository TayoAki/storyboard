import { getDb, retryOwnedDeadJob } from "@app/db";
import { respond } from "@/components/activity/respond";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Put a job that ran out of tries back in the queue. Only the account's own jobs. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  return respond(await retryOwnedDeadJob(getDb(), account.id, (await params).id));
}
