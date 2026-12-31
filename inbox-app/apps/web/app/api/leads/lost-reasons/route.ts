import { addLostReason } from "@app/db";
import { z } from "zod";
import { body, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ name: z.string().max(300) });

/** Add a reason a lead can be lost for. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    return { id: await addLostReason(db, accountId, (await body(request, schema, "Give the reason a name.")).name) };
  });
}
