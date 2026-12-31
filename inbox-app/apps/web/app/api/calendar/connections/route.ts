import { connectSandboxCalendar, getDb } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer } from "../shared";

/** Connect a sandbox mailbox to the built-in test calendar. Google and Microsoft start at /api/calendar/connect/start. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return answer(await connectSandboxCalendar(getDb(), (await requireAccount()).id));
}
