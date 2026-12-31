import { FIELD_TYPES } from "@app/core";
import { createPeopleField } from "@app/db";
import { z } from "zod";
import { body, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ name: z.string().max(200), appliesTo: z.enum(["contact", "company", "lead"]), type: z.enum(FIELD_TYPES), options: z.array(z.string().max(200)).max(100).optional() });

/** Make a field of the user’s own. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    return { id: await createPeopleField(db, accountId, await body(request, schema, "Give the field a name and choose what it holds.")) };
  });
}
