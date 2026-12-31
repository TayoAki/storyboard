import { moveLead } from "@app/db";
import { z } from "zod";
import { body, peopleRoute, type IdContext } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ stageId: z.string().max(100), lostReasonId: z.string().max(100).nullish(), lostNote: z.string().max(2000).nullish() });

/** Move a lead to a stage. Won and lost close it, and end its sequence. */
export async function POST(request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId, userId }) => {
    await moveLead(db, accountId, (await params).id, await body(request, schema, "Choose a stage."), userId);
    return {};
  });
}
