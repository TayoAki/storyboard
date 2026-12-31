import { fillPeopleSample } from "@app/db";
import { peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

/** Sandbox mailboxes only: made-up people, leads and sequences to look at. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, account, userId }) => {
    return fillPeopleSample(db, account, userId);
  });
}
