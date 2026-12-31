import { deletePeopleField, updatePeopleField } from "@app/db";
import { z } from "zod";
import { body, peopleRoute, type IdContext } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ name: z.string().max(200), options: z.array(z.string().max(200)).max(100).optional() });

/** Rename a field or change its options. */
export async function PATCH(request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    await updatePeopleField(db, accountId, (await params).id, await body(request, schema, "Give the field a name."));
    return {};
  });
}

/** Delete a field with everything filled in for it. */
export async function DELETE(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    await deletePeopleField(db, accountId, (await params).id);
    return {};
  });
}
