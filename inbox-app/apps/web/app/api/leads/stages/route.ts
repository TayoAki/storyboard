import { saveLeadStages } from "@app/db";
import { z } from "zod";
import { body, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ stages: z.array(z.object({ id: z.string().max(100).optional(), name: z.string().max(200), kind: z.enum(["open", "won", "lost"]) })).min(1).max(50), moveTo: z.record(z.string(), z.string()).optional() });

/** Save the whole pipeline: names, order, and where the leads of a deleted stage go. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    const { stages, moveTo } = await body(request, schema, "Every stage needs a name.");
    await saveLeadStages(db, accountId, stages, moveTo);
    return {};
  });
}
