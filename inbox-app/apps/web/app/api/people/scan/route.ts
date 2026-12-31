import { PEOPLE_SCAN_CAPS, requestPeopleScan } from "@app/db";
import { z } from "zod";
import { body, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ cap: z.number().refine((cap) => (PEOPLE_SCAN_CAPS as readonly number[]).includes(cap)) });

/** Ask the worker to read the mailbox for people. It reads only. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    return { id: await requestPeopleScan(db, accountId, (await body(request, schema, "Choose how many conversations to read.")).cap) };
  });
}
