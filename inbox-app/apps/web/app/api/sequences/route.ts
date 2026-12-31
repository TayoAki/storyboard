import { createSequence } from "@app/db";
import { body, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";
import { sequenceSchema } from "./_schema";

/** Write a new sequence. It starts paused. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId, userId }) => {
    return { id: await createSequence(db, accountId, await body(request, sequenceSchema, "Something in the form is not right."), userId) };
  });
}
