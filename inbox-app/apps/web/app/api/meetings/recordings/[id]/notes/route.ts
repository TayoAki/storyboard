import { getDb, writeNotesAgain } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, idOf, type RouteId } from "../../../shared";

/** Write the notes once more from what was said. */
export async function POST(_request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return answer(await writeNotesAgain(getDb(), (await requireAccount()).id, await idOf(route)));
}
