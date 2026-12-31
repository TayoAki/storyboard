import { deletePeopleNote, editPeopleNote } from "@app/db";
import { z } from "zod";
import { body, peopleRoute, type IdContext } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ body: z.string().max(20_000) });

/** Change a note. */
export async function PATCH(request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    await editPeopleNote(db, accountId, (await params).id, (await body(request, schema, "Write the note first.")).body);
    return {};
  });
}

/** Delete a note. */
export async function DELETE(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    await deletePeopleNote(db, accountId, (await params).id);
    return {};
  });
}
