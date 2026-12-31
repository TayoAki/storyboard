import { addTaskSamples, getDb } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer } from "../shared";

/** Fill a sandbox mailbox with sample tasks. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return answer(await addTaskSamples(getDb(), (await requireAccount()).id));
}
