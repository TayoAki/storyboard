import { randomUUID } from "node:crypto";
import type { Db, Queryable } from "../db";
import { canEncrypt, decryptSecret, encryptSecret, EncryptionKeyMissing } from "../notify/secrets";
import { checkAddress } from "../outbound";
import { enqueue } from "../queue";
import type { Discovery, Target } from "./protocol";

/** Tool servers the user connected, and the tools they list. The web app stores and shows; only the worker calls. */

export type ConnectionStatus = "checking" | "ready" | "failed" | "paused";
export type Connection = {
  id: string; name: string; url: string; host: string; status: ConnectionStatus; error: string | null;
  hasSecret: boolean; secretHint: string | null; protocol: string | null; serverName: string | null; serverVersion: string | null; leftOut: string[];
  lastCheckedAt: Date | null; lastOkAt: Date | null; sample: boolean; createdAt: Date;
  /** An app connected through Composio: its short name there. Null: a tool server. */
  app: string | null; appAccountId: string | null; /** The assistant may use what only reads without asking each time. */ lookups: boolean;
  tools: number; allowed: number; changed: number;
};
export type Definition = {
  id: string; connectionId: string; name: string; title: string | null; description: string; inputSchema: unknown; annotations: Record<string, unknown> | null;
  fingerprint: string;
  /** new: never allowed. allowed: usable. changed: allowed once, and the server has changed it since. gone: no longer listed. */
  state: "new" | "allowed" | "changed" | "gone";
  allowedDefinition: { title: string | null; description: string; inputSchema: unknown; annotations: unknown } | null;
  allowedAt: Date | null; changedAt: Date | null;
};
export type ToolResult<T = object> = ({ ok: true } & T) | { ok: false; error: string; field?: string };

export const TOOL_JOBS = { check: "tool-check", call: "tool-call", prepare: "tool-prepare" } as const;
export const MAX_CONNECTIONS = 20;
/** Checks by hand in one hour, for the whole mailbox. */
/** Tool servers and apps are counted apart: a mailbox may have this many of each. */
export const MAX_APPS = 100;
export const CHECKS_PER_HOUR = 30;
const NOT_FOUND = "That connection was not found.";
const cleanName = (name: string) => name.replace(/\s+/g, " ").trim();
const NAME_PROBLEM = "Give it a name of up to 60 characters.";

const USABLE = "t.allowed_fingerprint = t.fingerprint and t.gone_at is null";
const CHANGED = "t.allowed_fingerprint is not null and t.allowed_fingerprint <> t.fingerprint and t.gone_at is null";
const CONNECTIONS = `select c.*, (select count(*)::int from tool_definitions t where t.connection_id = c.id and t.gone_at is null) as tools,
  (select count(*)::int from tool_definitions t where t.connection_id = c.id and ${USABLE}) as allowed,
  (select count(*)::int from tool_definitions t where t.connection_id = c.id and ${CHANGED}) as changed from tool_connections c`;

const toConnection = (row: any): Connection => ({
  id: row.id, name: row.name, url: row.url, host: new URL(row.url).host, status: row.status, error: row.error, hasSecret: row.secret_enc !== null, secretHint: row.secret_hint,
  protocol: row.protocol, serverName: row.server_name, serverVersion: row.server_version, leftOut: row.left_out, lastCheckedAt: row.last_checked_at, lastOkAt: row.last_ok_at, sample: row.sample, createdAt: row.created_at,
  app: row.app, appAccountId: row.app_account_id, lookups: row.lookups,
  tools: row.tools, allowed: row.allowed, changed: row.changed,
});
const toDefinition = (row: any): Definition => ({
  id: row.id, connectionId: row.connection_id, name: row.name, title: row.title, description: row.description, inputSchema: row.input_schema, annotations: row.annotations, fingerprint: row.fingerprint,
  state: row.gone_at ? "gone" : !row.allowed_fingerprint ? "new" : row.allowed_fingerprint === row.fingerprint ? "allowed" : "changed",
  allowedDefinition: row.allowed_definition, allowedAt: row.allowed_at, changedAt: row.changed_at,
});

export async function listConnections(db: Queryable, accountId: string): Promise<Connection[]> {
  return (await db.query(`${CONNECTIONS} where c.mail_account_id = $1 order by c.created_at, c.id`, [accountId])).map(toConnection);
}
export async function getConnection(db: Queryable, accountId: string, id: string): Promise<Connection | null> {
  const [row] = await db.query(`${CONNECTIONS} where c.mail_account_id = $1 and c.id = $2`, [accountId, id]);
  return row ? toConnection(row) : null;
}
export async function listDefinitions(db: Queryable, accountId: string, connectionId: string): Promise<Definition[]> {
  return (await db.query("select * from tool_definitions where mail_account_id = $1 and connection_id = $2 order by gone_at is not null, name", [accountId, connectionId])).map(toDefinition);
}
export async function getDefinition(db: Queryable, accountId: string, id: string): Promise<{ tool: Definition; connection: Connection } | null> {
  const [row] = await db.query("select * from tool_definitions where mail_account_id = $1 and id = $2", [accountId, id]);
  if (!row) return null;
  return { tool: toDefinition(row), connection: (await getConnection(db, accountId, row.connection_id))! };
}
/** The tools that may be used now, for choosing one. An app has up to hundreds: of those only `toolId`, chosen on the app's own screen. */
export async function usableTools(db: Queryable, accountId: string, toolId?: string): Promise<{ id: string; name: string; title: string | null; connectionId: string; connectionName: string; inputSchema: unknown }[]> {
  const rows = await db.query(`select t.id, t.name, t.title, t.input_schema, c.id as connection_id, c.name as connection_name from tool_definitions t join tool_connections c on c.id = t.connection_id where t.mail_account_id = $1 and ${USABLE} and (c.app is null or t.id = $2) order by c.name, t.name`, [accountId, toolId ?? null]);
  return rows.map((row) => ({ id: row.id, name: row.name, title: row.title, connectionId: row.connection_id, connectionName: row.connection_name, inputSchema: row.input_schema }));
}

/** A key the user pastes: printable, one line. It goes into a header and nowhere else. */
function readSecret(input: string): { ok: true; value: string } | { ok: false; error: string } {
  const value = input.trim().replace(/^Bearer\s+/i, "");
  return /^[\x21-\x7e]{1,4000}$/.test(value) ? { ok: true, value } : { ok: false, error: "A key is one line of letters, digits and signs, without spaces." };
}
const hintOf = (secret: string) => (secret.length >= 12 ? secret.slice(-4) : "••••");

export const queueCheck = (tx: Queryable, accountId: string, connectionId: string) =>
  enqueue(tx, { type: TOOL_JOBS.check, key: `${TOOL_JOBS.check}:${connectionId}:${randomUUID()}`, payload: { accountId, connectionId }, maxAttempts: 2 });

export async function createConnection(db: Db, accountId: string, input: { name: string; url: string; secret?: string }): Promise<ToolResult<{ id: string }>> {
  const name = cleanName(input.name);
  if (!name || name.length > 60) return { ok: false, field: "name", error: NAME_PROBLEM };
  const address = checkAddress(input.url);
  if (!address.ok) return { ok: false, field: "url", error: address.error };
  const id = `tcn_${randomUUID()}`;
  let secret: { enc: string; hint: string } | null = null;
  if (input.secret?.trim()) {
    const read = readSecret(input.secret);
    if (!read.ok) return { ok: false, field: "secret", error: read.error };
    if (!canEncrypt()) return { ok: false, field: "secret", error: new EncryptionKeyMissing().message };
    secret = { enc: encryptSecret(read.value, id), hint: hintOf(read.value) };
  }
  return db.tx(async (tx) => {
    await tx.query("select 1 from mail_accounts where id = $1 for update", [accountId]);
    const held = await tx.query<{ url: string }>("select url from tool_connections where mail_account_id = $1 and app is null", [accountId]);
    if (held.length >= MAX_CONNECTIONS) return { ok: false as const, error: `You can have up to ${MAX_CONNECTIONS} connections. Remove one first.` };
    if (held.some((row) => row.url === address.url)) return { ok: false as const, field: "url", error: "You are already connected to that address." };
    await tx.query("insert into tool_connections (id, mail_account_id, name, url, secret_enc, secret_hint) values ($1,$2,$3,$4,$5,$6)", [id, accountId, name, address.url, secret?.enc ?? null, secret?.hint ?? null]);
    await queueCheck(tx, accountId, id);
    return { ok: true as const, id };
  });
}

/** Ask the worker to look at the server again. */
export async function requestCheck(db: Db, accountId: string, id: string): Promise<ToolResult> {
  return db.tx(async (tx) => {
    const [row] = await tx.query("select sample, status from tool_connections where id = $1 and mail_account_id = $2 for update", [id, accountId]);
    if (!row) return { ok: false as const, error: NOT_FOUND };
    if (row.sample) return { ok: false as const, error: "This is sample data. There is no server behind it." };
    const [recent] = await tx.query<{ n: number }>("select count(*)::int as n from jobs where type = $2 and payload->>'accountId' = $1 and created_at > now() - interval '1 hour'", [accountId, TOOL_JOBS.check]);
    if ((recent?.n ?? 0) >= CHECKS_PER_HOUR) return { ok: false as const, error: "That is a lot of checks in one hour. Try again later." };
    if (row.status !== "paused") await tx.query("update tool_connections set status = 'checking', error = null, updated_at = now() where id = $1", [id]);
    await queueCheck(tx, accountId, id);
    return { ok: true as const };
  });
}

export type ConnectionPatch = { name?: string; paused?: boolean; /** Empty: use no key. */ secret?: string };
export async function updateConnection(db: Db, accountId: string, id: string, patch: ConnectionPatch): Promise<ToolResult> {
  const now = await getConnection(db, accountId, id);
  if (!now) return { ok: false, error: NOT_FOUND };
  if (now.app && patch.secret !== undefined) return { ok: false, error: "An app is signed in to on its own page, not with a key kept here." };
  const name = patch.name === undefined ? now.name : cleanName(patch.name);
  if (!name || name.length > 60) return { ok: false, field: "name", error: NAME_PROBLEM };
  let secret: { enc: string | null; hint: string | null } | null = null;
  if (patch.secret !== undefined) {
    if (!patch.secret.trim()) secret = { enc: null, hint: null };
    else {
      const read = readSecret(patch.secret);
      if (!read.ok) return { ok: false, field: "secret", error: read.error };
      if (!canEncrypt()) return { ok: false, field: "secret", error: new EncryptionKeyMissing().message };
      secret = { enc: encryptSecret(read.value, id), hint: hintOf(read.value) };
    }
  }
  const status = patch.paused === true ? "paused" : patch.paused === false && now.status === "paused" ? (now.protocol ? "ready" : "checking") : now.status;
  return db.tx(async (tx) => {
    await tx.query("update tool_connections set name = $3, status = $4, secret_enc = case when $5 then $6 else secret_enc end, secret_hint = case when $5 then $7 else secret_hint end, updated_at = now() where id = $1 and mail_account_id = $2", [id, accountId, name, status, secret !== null, secret?.enc ?? null, secret?.hint ?? null]);
    if (!now.sample && (secret || (patch.paused === false && now.status === "paused"))) await queueCheck(tx, accountId, id);
    return { ok: true as const };
  });
}

/** Rules that use a step of this connection, or of one tool or step. They would stop working. */
export async function rulesUsingSteps(db: Queryable, accountId: string, where: { connectionId?: string; toolId?: string; stepId?: string }): Promise<{ id: string; name: string; stepId: string }[]> {
  return db.query(
    `select distinct r.id, r.name, s.id as "stepId" from rules r cross join lateral jsonb_array_elements(r.actions) a join tool_steps s on s.id = a->'params'->>'toolId' and s.mail_account_id = r.mail_account_id join tool_definitions t on t.id = s.tool_id
     where r.mail_account_id = $1 and a->>'type' = 'call_tool' and ($2::text is null or t.connection_id = $2) and ($3::text is null or t.id = $3) and ($4::text is null or s.id = $4) order by r.name`,
    [accountId, where.connectionId ?? null, where.toolId ?? null, where.stepId ?? null],
  );
}
const stillUsed = (rules: { name: string }[]) => `Still used by ${[...new Set(rules.map((rule) => `“${rule.name}”`))].join(", ")}. Take it out of ${rules.length === 1 ? "that rule" : "those rules"} first.`;

export async function removeConnection(db: Db, accountId: string, id: string): Promise<ToolResult> {
  if (!(await getConnection(db, accountId, id))) return { ok: false, error: NOT_FOUND };
  const using = await rulesUsingSteps(db, accountId, { connectionId: id });
  if (using.length) return { ok: false, error: stillUsed(using) };
  await db.query("delete from tool_connections where id = $1 and mail_account_id = $2", [id, accountId]);
  return { ok: true };
}
export { stillUsed };

/**
 * Allow a tool, or stop allowing it. Allowing names the description the person
 * was looking at: when the server has changed it since, nothing is allowed.
 */
export async function setToolAllowed(db: Queryable, accountId: string, id: string, allow: { fingerprint: string } | null): Promise<ToolResult> {
  if (!allow) {
    const rows = await db.query("update tool_definitions set allowed_fingerprint = null, allowed_definition = null, allowed_at = null where id = $1 and mail_account_id = $2 returning id", [id, accountId]);
    return rows.length ? { ok: true } : { ok: false, error: "That tool was not found." };
  }
  const rows = await db.query(
    `update tool_definitions set allowed_fingerprint = fingerprint, allowed_at = now(), allowed_definition = json_build_object('title', title, 'description', description, 'inputSchema', input_schema, 'annotations', annotations)
     where id = $1 and mail_account_id = $2 and fingerprint = $3 and gone_at is null returning id`,
    [id, accountId, allow.fingerprint],
  );
  if (rows.length) return { ok: true };
  const [exists] = await db.query("select 1 from tool_definitions where id = $1 and mail_account_id = $2", [id, accountId]);
  return { ok: false, error: exists ? "The server has changed this tool since you opened the page. Look at it again first." : "That tool was not found." };
}

// ---- worker only -------------------------------------------------------------

export type ConnectionRow = { id: string; mail_account_id: string; name: string; url: string; status: ConnectionStatus; secret_enc: string | null; protocol: string | null; last_ok_at: Date | null; sample: boolean; app: string | null; app_account_id: string | null };
export async function connectionRow(db: Queryable, accountId: string, id: string): Promise<ConnectionRow | null> {
  return (await db.query<ConnectionRow>("select * from tool_connections where id = $1 and mail_account_id = $2", [id, accountId]))[0] ?? null;
}
/** Throws EncryptionKeyMissing or SecretUnreadable. */
export const targetOf = (row: Pick<ConnectionRow, "id" | "url" | "secret_enc">): Target => ({ url: row.url, secret: row.secret_enc ? decryptSecret(row.secret_enc, row.id) : null });

/**
 * Write down what a check found. A tool of a server that the user allowed keeps
 * the description they allowed, so a change shows. An app's actions come from
 * Composio's own list: connecting the app allows them, and they stay allowed
 * when a description is improved. Every call is still shown and approved.
 */
export async function saveDiscovery(db: Db, row: ConnectionRow, found: Discovery): Promise<void> {
  await db.tx(async (tx) => {
    const [now] = await tx.query<{ status: string }>("select status from tool_connections where id = $1 for update", [row.id]);
    if (!now) return;
    if (!found.ok) {
      await tx.query("update tool_connections set status = case when status = 'paused' then status else 'failed' end, error = $2, last_checked_at = now(), updated_at = now() where id = $1", [row.id, found.error]);
      return;
    }
    for (const tool of found.tools) {
      await tx.query(
        `insert into tool_definitions (id, connection_id, mail_account_id, name, title, description, input_schema, annotations, fingerprint, version, allowed_fingerprint, allowed_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, case when $11 then $9 end, case when $11 then now() end)
         on conflict (connection_id, name) do update set title = excluded.title, description = excluded.description, input_schema = excluded.input_schema, annotations = excluded.annotations, fingerprint = excluded.fingerprint, version = excluded.version, gone_at = null,
           allowed_fingerprint = case when $11 and tool_definitions.allowed_fingerprint is not null then excluded.fingerprint else tool_definitions.allowed_fingerprint end,
           changed_at = case when tool_definitions.fingerprint <> excluded.fingerprint then now() else tool_definitions.changed_at end`,
        [`tdf_${randomUUID()}`, row.id, row.mail_account_id, tool.name, tool.title, tool.description, JSON.stringify(tool.inputSchema), tool.annotations ? JSON.stringify(tool.annotations) : null, tool.fingerprint, tool.version ?? null, row.app !== null],
      );
    }
    const names = found.tools.map((tool) => tool.name);
    await tx.query("update tool_definitions set gone_at = now() where connection_id = $1 and gone_at is null and not (name = any($2))", [row.id, names]);
    // One that was never allowed and is not listed any more has nothing to tell.
    await tx.query("delete from tool_definitions t where connection_id = $1 and gone_at is not null and allowed_fingerprint is null and not exists (select 1 from tool_steps s where s.tool_id = t.id)", [row.id]);
    await tx.query(
      `update tool_connections set status = case when status = 'paused' then status else 'ready' end, error = null, protocol = $2, server_name = $3, server_version = $4, left_out = $5, last_checked_at = now(), last_ok_at = now(), updated_at = now() where id = $1`,
      [row.id, found.protocol, found.serverName, found.serverVersion, found.leftOut],
    );
  });
}
