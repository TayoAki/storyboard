import { deleteLostReason, updateLostReason } from "@app/db";
import { z } from "zod";
import { body, peopleRoute, type IdContext } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ name: z.string().max(300).optional(), archived: z.boolean().optional() });

/** Rename a reason, stop offering it, or offer it again. */
export async function PATCH(request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    await updateLostReason(db, accountId, (await params).id, await body(request, schema, "Give the reason a name."));
    return {};
  });
}

/** Delete a reason no lead has. */
export async function DELETE(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    await deleteLostReason(db, accountId, (await params).id);
    return {};
  });
}
