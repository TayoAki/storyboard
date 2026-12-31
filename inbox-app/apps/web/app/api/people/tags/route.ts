import { createPeopleTag, TAG_TONES } from "@app/db";
import { z } from "zod";
import { body, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ name: z.string().max(200), tone: z.enum(TAG_TONES).optional() });

/** Make a tag. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    return { id: await createPeopleTag(db, accountId, await body(request, schema, "Give the tag a name.")) };
  });
}
