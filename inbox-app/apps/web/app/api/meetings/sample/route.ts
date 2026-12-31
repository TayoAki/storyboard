import { addMeetingSamples, getDb } from "@app/db";
import { devAccessDenied, requireMember } from "@/lib/account";
import { answer, writerOf } from "../shared";

/** Fill a sandbox mailbox with sample meetings. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { user, account } = await requireMember();
  return answer(await addMeetingSamples(getDb(), account.id, writerOf(user)));
}
