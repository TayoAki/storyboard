import { z } from "zod";
import { endpoint, ok, parseWith } from "@/lib/api-v1/handler";
import { changeOneViaApi } from "@/lib/api-v1/scheduled";

/** Cancel one scheduled action. It never runs. */
export const POST = endpoint("review:write", async (context) => {
  parseWith(z.strictObject({}), context.body ?? {}, "Cancel takes no body.");
  const id = context.params.id!;
  const { outcome } = await changeOneViaApi(context, { id, change: "cancel" });
  return ok({ id, outcome }, { resource: `action:${id}` });
});
