import { addCalendarSamples, getDb } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer } from "../shared";

/** Fill a sandbox account's calendar and booking page with sample data. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return answer(await addCalendarSamples(getDb(), (await requireAccount()).id));
}
