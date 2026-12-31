import { endpoint, ok, parseWith } from "@/lib/api-v1/handler";
import { decideViaApi, refuseRecipientEdits } from "@/lib/api-v1/review";
import { bulkSchema } from "@/lib/api-v1/schemas";

/** Approve or reject up to 200 waiting actions. Each item succeeds or fails on its own; the answer has one result per item. */
export const POST = endpoint("review:write", async (context) => {
  refuseRecipientEdits(context.body);
  const { items } = parseWith(bulkSchema, context.body);
  const results = await decideViaApi(context, items);
  const failed = results.filter((result) => !result.ok).length;
  return ok({ done: results.length - failed, failed, results: results.map(({ id, ok: fine, outcome, message }) => ({ id, ok: fine, outcome, message: message ?? null })) }, { resource: `actions:${results.length}` });
});
