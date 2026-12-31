import { randomUUID } from "node:crypto";
import { toolStepProblems, type StepValues } from "@app/core";
import type { Db, Queryable } from "../db";
import { assertMayChangeRules } from "../team/locks";
import { getDefinition, rulesUsingSteps, stillUsed, type Definition, type ToolResult } from "./connections";

/** Saved tool steps: what a rule names when it uses a connected tool. */

export type ToolStep = {
  id: string; name: string; toolId: string; toolName: string; toolTitle: string | null; toolState: Definition["state"]; connectionId: string; connectionName: string; values: StepValues; updatedAt: Date;
  rules: { id: string; name: string }[];
};
export const MAX_STEPS = 50;

const toStep = (row: any, rules: { id: string; name: string; stepId: string }[]): ToolStep => ({
  id: row.id, name: row.name, toolId: row.tool_id, toolName: row.tool_name, toolTitle: row.title, connectionId: row.connection_id, connectionName: row.connection_name, values: row.values_from, updatedAt: row.updated_at,
  toolState: row.gone_at ? "gone" : !row.allowed_fingerprint ? "new" : row.allowed_fingerprint === row.fingerprint ? "allowed" : "changed",
  rules: rules.filter((rule) => rule.stepId === row.id).map(({ id, name }) => ({ id, name })),
});
const STEPS = `select s.*, t.name as tool_name, t.title, t.fingerprint, t.allowed_fingerprint, t.gone_at, c.id as connection_id, c.name as connection_name
  from tool_steps s join tool_definitions t on t.id = s.tool_id join tool_connections c on c.id = t.connection_id`;

export async function listSteps(db: Queryable, accountId: string, toolId?: string): Promise<ToolStep[]> {
  const rows = await db.query(`${STEPS} where s.mail_account_id = $1 and ($2::text is null or s.tool_id = $2) order by s.name, s.id`, [accountId, toolId ?? null]);
  const rules = await rulesUsingSteps(db, accountId, toolId ? { toolId } : {});
  return rows.map((row) => toStep(row, rules));
}
export async function getStep(db: Queryable, accountId: string, id: string): Promise<ToolStep | null> {
  const [row] = await db.query(`${STEPS} where s.mail_account_id = $1 and s.id = $2`, [accountId, id]);
  return row ? toStep(row, await rulesUsingSteps(db, accountId, { stepId: id })) : null;
}

export type StepInput = { name: string; toolId: string; values: StepValues };
export type StepResult = ToolResult<{ id: string }> & { problems?: Record<string, string> };

/** Save a step. `id`: change that one. Its tool stays the same for good, because its values belong to that tool. */
export async function saveStep(db: Db, accountId: string, input: StepInput, id?: string): Promise<StepResult> {
  const name = input.name.replace(/\s+/g, " ").trim();
  if (!name || name.length > 80) return { ok: false, field: "name", error: "Give the step a name of up to 80 characters." };
  const current = id ? await getStep(db, accountId, id) : null;
  if (id && !current) return { ok: false, error: "That step was not found." };
  // Changing what a step sends changes every rule that uses it.
  if (current) await assertMayChangeRules(db, accountId, current.rules.map((rule) => rule.id));
  const found = await getDefinition(db, accountId, current?.toolId ?? input.toolId);
  if (!found || (!current && found.tool.state !== "allowed")) return { ok: false, field: "toolId", error: "Choose a tool you have allowed." };
  const problems = toolStepProblems(found.tool.inputSchema, input.values);
  if (Object.keys(problems).length) return { ok: false, error: "Some values need another look.", problems };
  const values = JSON.stringify(Object.fromEntries(Object.entries(input.values).filter(([, value]) => value.source !== "fixed" || value.text)));
  return db.tx(async (tx) => {
    await tx.query("select 1 from mail_accounts where id = $1 for update", [accountId]);
    const [same] = await tx.query("select 1 from tool_steps where mail_account_id = $1 and lower(name) = lower($2) and id <> $3", [accountId, name, id ?? ""]);
    if (same) return { ok: false as const, field: "name", error: "Another step has that name." };
    if (id) {
      await tx.query("update tool_steps set name = $3, values_from = $4, updated_at = now() where id = $1 and mail_account_id = $2", [id, accountId, name, values]);
      return { ok: true as const, id };
    }
    const [held] = await tx.query<{ n: number }>("select count(*)::int as n from tool_steps where mail_account_id = $1", [accountId]);
    if ((held?.n ?? 0) >= MAX_STEPS) return { ok: false as const, error: `You can have up to ${MAX_STEPS} steps. Remove one first.` };
    const made = `tst_${randomUUID()}`;
    await tx.query("insert into tool_steps (id, mail_account_id, tool_id, name, values_from) values ($1,$2,$3,$4,$5)", [made, accountId, input.toolId, name, values]);
    return { ok: true as const, id: made };
  });
}

export async function removeStep(db: Queryable, accountId: string, id: string): Promise<ToolResult> {
  const step = await getStep(db, accountId, id);
  if (!step) return { ok: false, error: "That step was not found." };
  if (step.rules.length) return { ok: false, error: stillUsed(step.rules) };
  await db.query("delete from tool_steps where id = $1 and mail_account_id = $2", [id, accountId]);
  return { ok: true };
}
