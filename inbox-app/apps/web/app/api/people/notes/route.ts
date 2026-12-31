import { addPeopleNote } from "@app/db";
import { z } from "zod";
import { body, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ about: z.object({ type: z.enum(["contact", "company", "lead"]), id: z.string().max(100) }), body: z.string().max(20_000) });

/** Write a note about a person, a company or a lead. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId, userId }) => {
    const input = await body(request, schema, "Write the note first.");
    return { id: await addPeopleNote(db, accountId, input.about, input.body, userId) };
  });
}
