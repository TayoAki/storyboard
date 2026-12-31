import { savePeopleSegment } from "@app/db";
import { z } from "zod";
import { body, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ name: z.string().max(300), filter: z.record(z.string(), z.unknown()) });

/** Save a set of conditions as a segment. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    return { id: await savePeopleSegment(db, accountId, await body(request, schema, "Give the segment a name and a condition.")) };
  });
}
