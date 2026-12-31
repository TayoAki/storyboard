import { PeopleError, stopEnrollments } from "@app/db";
import { peopleRoute, type IdContext } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

/** Take one person out of a sequence. Like pausing, this only ever stops email, so it has its own address and needs less. */
export async function POST(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId, userId }) => {
    const stopped = await stopEnrollments(db, accountId, [(await params).id], userId);
    if (!stopped) throw new PeopleError("That person is not in a sequence any more. Reload the page to see where they are now.", 409);
    return {};
  });
}
