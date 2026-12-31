import { getRule, type Db } from "@app/db";
import { parseRule } from "@/lib/rule-schema";
import { ApiError } from "./errors";
import { toApiRule } from "./serialize";

/**
 * A rule body, checked by the web app's own schema (lib/rule-schema.ts), so
 * the API cannot store a rule the rule builder would refuse: the same trust
 * levels, the same single fixed forwarding address, the same lead-rule checks.
 * `current` is the rule being replaced, for settings the body leaves out.
 */
export function readRule(body: unknown, current?: Parameters<typeof parseRule>[1]) {
  const parsed = parseRule(body, current);
  if (!parsed.ok) throw new ApiError("validation_failed", parsed.error, parsed.issues);
  return parsed.rule;
}

export async function ruleOr404(db: Db, accountId: string, id: string) {
  const rule = await getRule(db, accountId, id);
  if (!rule) throw new ApiError("not_found", "No rule with that id in this account.");
  return toApiRule(rule);
}

/** Postgres' unique violation on (account, name). */
export function nameTaken(error: unknown): never {
  if ((error as { code?: string })?.code === "23505") throw new ApiError("name_taken", "A rule with that name already exists. Choose another name.");
  throw error;
}
