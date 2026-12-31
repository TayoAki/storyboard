import { deleteSequence, setSequenceStatus, updateSequence } from "@app/db";
import { z } from "zod";
import { body, peopleRoute, type IdContext } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";
import { sequenceSchema } from "../_schema";

const statusSchema = z.object({ status: z.enum(["active", "paused", "archived"]) });

/** Change a sequence, also while people are in it. */
export async function PUT(request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId, userId }) => {
    await updateSequence(db, accountId, (await params).id, await body(request, sequenceSchema, "Something in the form is not right."), userId);
    return {};
  });
}

/** Switch a sequence on, pause it, or archive it. */
export async function PATCH(request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId, userId }) => {
    await setSequenceStatus(db, accountId, (await params).id, (await body(request, statusSchema, "Choose on, paused or archived.")).status, userId);
    return {};
  });
}

/** Delete a sequence nobody was ever in. */
export async function DELETE(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    await deleteSequence(db, accountId, (await params).id);
    return {};
  });
}
