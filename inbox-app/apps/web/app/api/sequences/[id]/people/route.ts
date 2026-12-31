import { enrollPeople } from "@app/db";
import { z } from "zod";
import { body, peopleRoute, type IdContext } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ people: z.array(z.object({ contactId: z.string().max(100), leadId: z.string().max(100).nullish() })).min(1).max(500) });

/** Start people in a sequence. The answer names everyone who could not, and why. */
export async function POST(request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId, userId }) => {
    const result = await enrollPeople(db, accountId, (await params).id, (await body(request, schema, "Choose at least one person.")).people, { userId });
    return { started: result.started.length, refused: result.refused };
  });
}
