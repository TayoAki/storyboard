import { deletePeopleTag, TAG_TONES, updatePeopleTag } from "@app/db";
import { z } from "zod";
import { body, peopleRoute, type IdContext } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ name: z.string().max(200), tone: z.enum(TAG_TONES) });

/** Rename or recolour a tag. */
export async function PATCH(request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    await updatePeopleTag(db, accountId, (await params).id, await body(request, schema, "Give the tag a name."));
    return {};
  });
}

/** Delete a tag. The people who had it stay. */
export async function DELETE(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    await deletePeopleTag(db, accountId, (await params).id);
    return {};
  });
}
