import { setSequenceStatus } from "@app/db";
import { peopleRoute, type IdContext } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

/** Pause a sequence. It has its own address because it takes less than starting one: whoever sees something go wrong may stop it, also in a team where only admins send. */
export async function POST(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId, userId }) => {
    await setSequenceStatus(db, accountId, (await params).id, "paused", userId);
    return {};
  });
}
