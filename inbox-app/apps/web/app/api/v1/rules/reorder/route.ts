import { reorderRules } from "@app/db";
import { ApiError } from "@/lib/api-v1/errors";
import { endpoint, ok, parseWith } from "@/lib/api-v1/handler";
import { reorderSchema } from "@/lib/api-v1/schemas";

/** Set the order rules are checked in. `ids` names every rule of the account once, first to last. */
export const POST = endpoint("rules:write", async ({ db, account, body }) => {
  const { ids } = parseWith(reorderSchema, body, "Send { \"ids\": [...] } with every rule id in the new order.");
  if (!(await reorderRules(db, account.id, ids))) throw new ApiError("stale_rule_list");
  return ok({ ids }, { resource: "rules:order" });
});
