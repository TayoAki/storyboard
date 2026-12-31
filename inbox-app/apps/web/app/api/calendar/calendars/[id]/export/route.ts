import { exportIcs, getDb } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { icsAnswer } from "../../../ics";
import { refuse } from "../../../shared";

/** A whole calendar as an .ics file. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const file = await exportIcs(getDb(), (await requireAccount()).id, { calendarId: (await params).id });
  return file ? icsAnswer(file) : refuse(404, "That calendar was not found.");
}
