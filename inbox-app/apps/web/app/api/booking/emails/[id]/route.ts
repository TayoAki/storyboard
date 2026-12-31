import { getDb, resendBookingEmail } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer } from "@/app/api/calendar/shared";

/** Send a failed or interrupted booking email once more, because the host asked. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const result = await resendBookingEmail(getDb(), (await requireAccount()).id, (await params).id);
  return result.ok ? answer(result) : answer({ ok: false, error: "That email was not found, or cannot be sent again because the booking changed." });
}
