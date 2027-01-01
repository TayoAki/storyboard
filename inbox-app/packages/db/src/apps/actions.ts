import { argumentProblems, CHANGING_WORDS, readsOnly } from "@app/core";
import type { Db, Queryable } from "../db";
import { insertCall } from "../tools/calls";
import { getDefinition, type ToolResult } from "../tools/connections";

/** What connected apps can do: finding an action among hundreds, and writing one down to be approved. */
export type AppAction = { id: string; connectionId: string; connectionName: string; app: string; name: string; title: string; description: string; reads: boolean; allowed: boolean; inputSchema: unknown };
type Filter = { connectionId?: string; words?: string; kind?: "reads" | "changes"; allowed?: boolean; limit?: number; offset?: number };
const READS = `(t.annotations->>'readOnlyHint' = 'true' and t.annotations->>'createHint' is null and t.annotations->>'updateHint' is null and t.annotations->>'deleteHint' is null and t.annotations->>'destructiveHint' is null and t.name !~* '${CHANGING_WORDS}')`;

/** Words need not all fit: the more of them stand in an action's name, the higher it comes, and the common ones first among equals. */
export async function searchActions(db: Queryable, accountId: string, { connectionId, words, kind, allowed, limit = 30, offset = 0 }: Filter): Promise<{ actions: AppAction[]; total: number }> {
  const terms = [...new Set((words ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((term) => term.length > 1))].slice(0, 10);
  const score = `(select coalesce(sum(case when lower(coalesce(t.title, '') || ' ' || t.name) ~ ('(^|[^a-z0-9])' || w) then 4 when position(w in lower(coalesce(t.title, '') || ' ' || t.name)) > 0 then 2 when position(w in lower(t.description)) > 0 then 1 else 0 end), 0) from unnest($3::text[]) w)`;
  const from = `from tool_definitions t join tool_connections c on c.id = t.connection_id where t.mail_account_id = $1 and c.app is not null and c.status <> 'paused' and t.gone_at is null
    and ($2::text is null or c.id = $2) and ($3::text[] = '{}' or ${score} > 0) and ($4::text is null or ($4 = 'reads') = coalesce(${READS}, false)) and ($5::boolean is null or (t.allowed_fingerprint is not null) = $5)`;
  const args = [accountId, connectionId ?? null, terms, kind ?? null, allowed ?? null];
  const rows = await db.query(
    `select t.id, t.name, t.title, t.description, t.annotations, t.input_schema, t.allowed_fingerprint, c.id as connection_id, c.name as connection_name, c.app ${from} order by ${score} desc, (t.annotations->>'important') is null, length(t.name), t.name limit $6 offset $7`,
    [...args, Math.min(100, limit), offset]);
  const [count] = await db.query<{ n: number }>(`select count(*)::int as n ${from}`, args);
  return {
    total: count!.n,
    actions: rows.map((row) => ({ id: row.id, connectionId: row.connection_id, connectionName: row.connection_name, app: row.app, name: row.name, title: row.title ?? row.name, description: row.description, reads: readsOnly(row.annotations, row.name), allowed: row.allowed_fingerprint !== null, inputSchema: row.input_schema })),
  };
}

/** Calls the assistant prepared that nobody answered. More than this, and the oldest go. */
const KEEP_WAITING = 15;
/** Write down what the assistant would do in an app, for the person to read and approve. Nothing is sent. */
export async function prepareAppCall(db: Db, accountId: string, actionId: string, values: unknown): Promise<ToolResult<{ id: string; digest: string; argumentsText: string }>> {
  const found = await getDefinition(db, accountId, actionId);
  if (!found || !found.connection.app) return { ok: false, error: "There is no such action. Use an id from find_app_actions." };
  const { tool, connection } = found;
  if (tool.state !== "allowed") return { ok: false, error: "That action is switched off for this mailbox." };
  if (connection.status === "paused") return { ok: false, error: `${connection.name} is paused.` };
  if (!connection.protocol) return { ok: false, error: `${connection.name} has not been checked yet. Try again in a minute.` };
  const problems = argumentProblems(tool.inputSchema, values);
  if (problems.length) return { ok: false, error: problems.slice(0, 8).join(" ") };
  return db.tx(async (tx) => {
    await tx.query(
      `update tool_calls set status = 'rejected', finished_at = now() where id in (select c.id from tool_calls c join tool_connections t on t.id = c.connection_id where c.mail_account_id = $1 and c.action_id is null and c.status = 'waiting' and t.app is not null order by c.created_at desc offset ${KEEP_WAITING - 1})`, [accountId]);
    const argumentsText = JSON.stringify(values);
    const id = await insertCall(tx, { accountId, connection, tool, argumentsText });
    const [row] = id ? await tx.query<{ digest: string }>("select digest from tool_calls where id = $1", [id]) : [];
    return id && row ? { ok: true as const, id, digest: row.digest, argumentsText } : { ok: false as const, error: "The call could not be written down." };
  });
}
