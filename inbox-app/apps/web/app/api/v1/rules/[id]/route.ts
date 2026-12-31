import { deleteRule, getRule, managedRule, setRuleEnabled, updateRule } from "@app/db";
import { z } from "zod";
import { ApiError } from "@/lib/api-v1/errors";
import { endpoint, ok, parseWith } from "@/lib/api-v1/handler";
import { nameTaken, readRule, ruleOr404 } from "@/lib/api-v1/rules";
import { enabledSchema } from "@/lib/api-v1/schemas";

const missing = () => new ApiError("not_found", "No rule with that id in this account.");

export const GET = endpoint("read", async ({ db, account, params }) => ok(await ruleOr404(db, account.id, params.id!)));

/** Replace the whole rule. Its place in the list is kept. */
export const PUT = endpoint("rules:write", async ({ db, account, params, body }) => {
  const id = params.id!;
  const managed = managedRule(account.id, id);
  if (managed) {
    await ruleOr404(db, account.id, id);
    throw new ApiError("managed_rule", `The app keeps this rule itself. Change it on the ${managed.screen} screen instead.`);
  }
  const updated = await updateRule(db, account.id, id, readRule(body, (await getRule(db, account.id, id)) ?? undefined)).catch(nameTaken);
  if (!updated) throw missing();
  return ok(await ruleOr404(db, account.id, id), { resource: `rule:${id}` });
});

/** Turn a rule on or off. */
export const PATCH = endpoint("rules:write", async ({ db, account, params, body }) => {
  const id = params.id!;
  const { enabled } = parseWith(enabledSchema, body, "Send { \"enabled\": true } or { \"enabled\": false }.") as z.output<typeof enabledSchema>;
  if (!(await setRuleEnabled(db, account.id, id, enabled))) throw missing();
  return ok(await ruleOr404(db, account.id, id), { resource: `rule:${id}` });
});

export const DELETE = endpoint("rules:write", async ({ db, account, params }) => {
  const id = params.id!;
  if (!(await deleteRule(db, account.id, id))) throw missing();
  return ok({ id, deleted: true }, { resource: `rule:${id}` });
});
