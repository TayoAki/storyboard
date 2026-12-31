import { endpoint, ok, parseWith } from "@/lib/api-v1/handler";
import { changeOneViaApi } from "@/lib/api-v1/scheduled";
import { rescheduleSchema } from "@/lib/api-v1/schemas";

/** Move one scheduled action to another time. */
export const POST = endpoint("review:write", async (context) => {
  const { runAt } = parseWith(rescheduleSchema, context.body);
  const id = context.params.id!;
  const result = await changeOneViaApi(context, { id, change: "reschedule", runAt: new Date(runAt) });
  return ok({ id, outcome: result.outcome, runAt: result.runAt }, { resource: `action:${id}` });
});
