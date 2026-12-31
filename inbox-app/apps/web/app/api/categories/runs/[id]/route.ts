import { CategoryError, getCategoryRun, getDb } from "@app/db";
import { withAccount, type IdContext } from "../../_lib";
import { devAccessDenied } from "@/lib/account";

/** Progress of one run, sender by sender. */
export async function GET(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => {
    const found = await getCategoryRun(getDb(), accountId, (await params).id);
    if (!found) throw new CategoryError("That run no longer exists.", 404);
    return found;
  });
}
