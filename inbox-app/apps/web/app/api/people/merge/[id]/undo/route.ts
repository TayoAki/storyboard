import { undoMerge } from "@app/db";
import { peopleRoute, type IdContext } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

/** Take a merge apart again. */
export async function POST(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId, userId }) => {
    return undoMerge(db, accountId, (await params).id, userId);
  });
}
