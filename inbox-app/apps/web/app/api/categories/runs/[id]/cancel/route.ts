import { cancelCategoryRun, CategoryError, getDb } from "@app/db";
import { withAccount, type IdContext } from "../../../_lib";
import { devAccessDenied } from "@/lib/account";

/** Stop a run. Senders it already sorted keep their category. */
export async function POST(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => {
    if (!(await cancelCategoryRun(getDb(), accountId, (await params).id))) throw new CategoryError("That run is not going on any more.", 409);
    return { ok: true };
  });
}
