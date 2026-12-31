import { randomUUID } from "node:crypto";
import { listRules, upsertRule } from "@app/db";
import { endpoint, ok, parseWith } from "@/lib/api-v1/handler";
import { pageBody, pageInMemory, readPage } from "@/lib/api-v1/pagination";
import { nameTaken, readRule, ruleOr404 } from "@/lib/api-v1/rules";
import { pageQuerySchema } from "@/lib/api-v1/schemas";
import { toApiRule } from "@/lib/api-v1/serialize";

/** The account's rules in the order they are checked. */
export const GET = endpoint("read", async ({ db, account, query }) => {
  parseWith(pageQuerySchema, Object.fromEntries(query));
  const rules = await listRules(db, account.id);
  const { data, nextCursor } = pageInMemory(rules, readPage(query), (rule) => [rule.position, rule.id], ["number", "string"], (a, b) =>
    a[0] !== b[0] ? Number(a[0]) - Number(b[0]) : a[1]! < b[1]! ? -1 : a[1]! > b[1]! ? 1 : 0,
  );
  return { body: pageBody(data.map(toApiRule), nextCursor) };
});

/** Create a rule. It goes to the bottom of the list. */
export const POST = endpoint("rules:write", async ({ db, account, body }) => {
  const rule = readRule(body);
  const id = `rule_${randomUUID()}`;
  await upsertRule(db, account.id, { id, ...rule }).catch(nameTaken);
  return ok(await ruleOr404(db, account.id, id), { status: 201, resource: `rule:${id}` });
});
