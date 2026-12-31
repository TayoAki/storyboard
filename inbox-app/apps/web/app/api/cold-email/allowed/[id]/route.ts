import { CategoryError, getDb, removeColdAllowed } from "@app/db";
import { withAccount, type IdContext } from "../../../categories/_lib";
import { devAccessDenied } from "@/lib/account";

/** Take a sender off the list, so their next email is judged like anybody else's. */
export async function DELETE(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => {
    if (!(await removeColdAllowed(getDb(), accountId, (await params).id))) throw new CategoryError("That sender is not on the list any more.", 404);
    return { ok: true };
  });
}
