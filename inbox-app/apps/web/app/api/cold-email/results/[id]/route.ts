import { CategoryError, correctColdCheck, getColdCheck, getDb } from "@app/db";
import { z } from "zod";
import { readBody, withAccount, type IdContext } from "../../../categories/_lib";
import { devAccessDenied } from "@/lib/account";

const gone = () => new CategoryError("That result no longer exists.", 404);

export async function GET(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => {
    const found = await getColdCheck(getDb(), accountId, (await params).id);
    if (!found) throw gone();
    return found;
  });
}

/** The user's own answer. "Not cold" also takes back what the filter did; the worker does that within moments. */
export async function POST(request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => {
    const { cold } = await readBody(request, z.object({ cold: z.boolean() }), "Say whether the email was cold.");
    const done = await correctColdCheck(getDb(), accountId, (await params).id, cold);
    if (!done) throw gone();
    return { ok: true, ...done };
  });
}
