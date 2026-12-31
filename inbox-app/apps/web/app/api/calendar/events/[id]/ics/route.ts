import { exportIcs, getDb } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { icsAnswer } from "../../../ics";
import { refuse } from "../../../shared";

/** One event as an .ics file, with its changed dates when it repeats. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const file = await exportIcs(getDb(), (await requireAccount()).id, { eventId: (await params).id });
  return file ? icsAnswer(file) : refuse(404, "That event was not found.");
}
