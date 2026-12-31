import { z } from "zod";
import { endpoint, ok, parseWith } from "@/lib/api-v1/handler";
import { decideOneViaApi } from "@/lib/api-v1/review";

/** Reject one waiting action. It never runs. */
export const POST = endpoint("review:write", async (context) => {
  parseWith(z.strictObject({}), context.body ?? {}, "Reject takes no body.");
  const id = context.params.id!;
  return ok(await decideOneViaApi(context, { id, decision: "reject" }), { resource: `action:${id}` });
});
