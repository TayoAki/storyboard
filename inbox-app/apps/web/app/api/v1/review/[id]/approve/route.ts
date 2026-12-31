import { endpoint, ok, parseWith } from "@/lib/api-v1/handler";
import { decideOneViaApi, refuseRecipientEdits } from "@/lib/api-v1/review";
import { approveSchema } from "@/lib/api-v1/schemas";

/** Approve one waiting action; the worker then runs it. The text may be edited, never the recipient. */
export const POST = endpoint("review:write", async (context) => {
  refuseRecipientEdits(context.body);
  const { edited } = parseWith(approveSchema, context.body ?? {});
  const id = context.params.id!;
  return ok(await decideOneViaApi(context, { id, decision: "approve", edited }), { resource: `action:${id}` });
});
