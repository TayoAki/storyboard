import { removeDoNotContact } from "@app/db";
import { peopleRoute, type IdContext } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

/** Take an entry off the list. Nothing starts again by itself. */
export async function DELETE(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    await removeDoNotContact(db, accountId, (await params).id);
    return {};
  });
}
