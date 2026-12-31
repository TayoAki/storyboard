import { deletePeopleSegment, savePeopleSegment } from "@app/db";
import { z } from "zod";
import { body, peopleRoute, type IdContext } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ name: z.string().max(300), filter: z.record(z.string(), z.unknown()) });

/** Change a segment. */
export async function PUT(request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    await savePeopleSegment(db, accountId, { ...(await body(request, schema, "Give the segment a name and a condition.")), id: (await params).id });
    return {};
  });
}

/** Delete a segment. The people in it stay. */
export async function DELETE(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    await deletePeopleSegment(db, accountId, (await params).id);
    return {};
  });
}
