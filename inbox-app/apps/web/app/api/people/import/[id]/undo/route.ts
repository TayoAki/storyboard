import { undoPeopleImport } from "@app/db";
import { peopleRoute, type IdContext } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

/** Take out the people an import made, unless they have become more than that. */
export async function POST(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    return undoPeopleImport(db, accountId, (await params).id);
  });
}
