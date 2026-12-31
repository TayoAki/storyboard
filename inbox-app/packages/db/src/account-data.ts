import { actorProblem } from "./actor";
import type { Db, Queryable } from "./db";

/**
 * Export and delete everything that belongs to one mail account.
 *
 * Tables are discovered from the live schema rather than listed here, so a
 * table added by another feature is covered as soon as it either has a
 * `mail_account_id` column or a foreign key that leads back to the account
 * (for example actions_log -> decisions -> mail_accounts).
 */

export type AccountTable = {
  table: string;
  /** SQL condition selecting this account's rows; `$1` is the account id. */
  where: string;
  /** How the table was linked to the account, for the export's own documentation. */
  via: string;
};

type ForeignKey = { child_table: string; child_column: string; parent_table: string; parent_column: string };

const ROOT = "mail_accounts";
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
/** Column names whose values are credentials: present in the export as a marker, never as the value. */
const SECRET_COLUMN = /token|secret|password|api_key|_enc$/i;
export const REDACTED = "[not exported]";

async function foreignKeys(db: Queryable): Promise<ForeignKey[]> {
  return db.query<ForeignKey>(
    `select child.relname as child_table, ca.attname as child_column, parent.relname as parent_table, pa.attname as parent_column
     from pg_constraint c
     join pg_class child on child.oid = c.conrelid
     join pg_namespace n on n.oid = child.relnamespace
     join pg_class parent on parent.oid = c.confrelid
     join pg_attribute ca on ca.attrelid = c.conrelid and ca.attnum = c.conkey[1]
     join pg_attribute pa on pa.attrelid = c.confrelid and pa.attnum = c.confkey[1]
     where c.contype = 'f' and n.nspname = current_schema() and array_length(c.conkey, 1) = 1
     order by child.relname, ca.attname`,
  );
}

/**
 * Every table holding rows of an account, children before parents (the order
 * in which rows can be deleted). Does not include mail_accounts or users.
 */
export async function discoverAccountTables(db: Queryable): Promise<AccountTable[]> {
  const direct = await db.query<{ table_name: string }>(
    `select c.table_name from information_schema.columns c
     join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
     where c.table_schema = current_schema() and c.column_name = 'mail_account_id' and t.table_type = 'BASE TABLE'
     order by c.table_name`,
  );
  const found = new Map<string, AccountTable>();
  for (const { table_name } of direct) found.set(table_name, { table: table_name, where: `"mail_account_id" = $1`, via: "mail_account_id column" });

  // Follow foreign keys outward from the account until nothing new turns up.
  const keys = (await foreignKeys(db)).filter((key) => key.child_table !== key.parent_table);
  const whereOf = (table: string) => (table === ROOT ? `"id" = $1` : found.get(table)?.where);
  for (let changed = true; changed; ) {
    changed = false;
    for (const key of keys) {
      if (key.child_table === ROOT || key.child_table === "users" || found.has(key.child_table)) continue;
      const parentWhere = whereOf(key.parent_table);
      if (!parentWhere) continue;
      found.set(key.child_table, {
        table: key.child_table,
        where: `${quote(key.child_column)} in (select ${quote(key.parent_column)} from ${quote(key.parent_table)} where ${parentWhere})`,
        via: `${key.child_column} -> ${key.parent_table}.${key.parent_column}`,
      });
      changed = true;
    }
  }

  // Children first: visit every table that points at this one before the table itself.
  const ordered: AccountTable[] = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (table: string) => {
    if (state.has(table)) return; // done, or a cycle: either way do not recurse again
    state.set(table, "visiting");
    for (const key of keys) if (key.parent_table === table && found.has(key.child_table)) visit(key.child_table);
    state.set(table, "done");
    ordered.push(found.get(table)!);
  };
  for (const table of [...found.keys()].sort()) visit(table);
  return ordered;
}

/** Queue jobs carry the account id in their payload or key rather than in a column. */
const JOBS_WHERE = `(payload->>'accountId' = $1 or payload->>'mailAccountId' = $1 or payload->>'mail_account_id' = $1 or payload->>'account_id' = $1 or $1 = any(string_to_array(key, ':')))`;

async function hasJobsTable(db: Queryable): Promise<boolean> {
  return (await db.query("select 1 from information_schema.tables where table_schema = current_schema() and table_name = 'jobs'")).length > 0;
}

function redact(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value !== null && SECRET_COLUMN.test(key) ? REDACTED : value])));
}

export type AccountExport = {
  format: "inbox-app-export";
  version: 1;
  exportedAt: string;
  account: Record<string, unknown>;
  user: Record<string, unknown> | null;
  /** Table name -> this account's rows. Includes tables with no rows, so the list of what was checked is visible. */
  tables: Record<string, Record<string, unknown>[]>;
  /** How each table was linked to the account. */
  sources: Record<string, string>;
  notes: string[];
};

/** Every row belonging to the account, as plain JSON-ready data. Returns null when the account does not exist. */
export async function exportAccountData(db: Queryable, accountId: string): Promise<AccountExport | null> {
  const account = (await db.query(`select * from ${quote(ROOT)} where id = $1`, [accountId]))[0];
  if (!account) return null;
  const user = (await db.query("select * from users where id = $1", [account.user_id]))[0] ?? null;

  const tables: AccountExport["tables"] = {};
  const sources: AccountExport["sources"] = {};
  for (const entry of (await discoverAccountTables(db)).sort((a, b) => a.table.localeCompare(b.table))) {
    tables[entry.table] = redact(await db.query(`select * from ${quote(entry.table)} where ${entry.where} order by ${quote(entry.table)}.ctid`, [accountId]));
    sources[entry.table] = entry.via;
  }
  if (await hasJobsTable(db)) {
    tables.jobs = redact(await db.query(`select * from jobs where ${JOBS_WHERE} order by id`, [accountId]));
    sources.jobs = "account id in the job payload or key";
  }

  return {
    format: "inbox-app-export",
    version: 1,
    exportedAt: new Date().toISOString(),
    account: redact([account])[0]!,
    user: user ? redact([user])[0]! : null,
    tables,
    sources,
    notes: [
      "Tables are found from the database schema at export time, so this file covers every feature installed when it was made.",
      `Columns that hold credentials are shown as "${REDACTED}".`,
      "Email bodies are not stored for connected mailboxes; the sandbox mailbox (sandbox_messages) is the exception because it is the mailbox.",
    ],
  };
}

export type DeleteResult = { deleted: Record<string, number>; total: number };

/**
 * Remove everything the account has accumulated: rules, decisions, logs,
 * settings, queued jobs and any other feature's rows. The mail_accounts and
 * users rows stay, so the app is back at its first-run state for the same
 * mailbox. Runs in one transaction: all of it happens or none of it.
 */
export async function deleteAccountData(db: Db, accountId: string): Promise<DeleteResult> {
  const refused = actorProblem(accountId, "owner");
  if (refused) throw new Error(refused);
  return db.tx(async (tx) => {
    const deleted: Record<string, number> = {};
    if (await hasJobsTable(tx)) deleted.jobs = (await tx.query(`delete from jobs where ${JOBS_WHERE} returning 1`, [accountId])).length;
    for (const entry of await discoverAccountTables(tx)) {
      deleted[entry.table] = (await tx.query(`delete from ${quote(entry.table)} where ${entry.where} returning 1`, [accountId])).length;
    }
    return { deleted, total: Object.values(deleted).reduce((sum, n) => sum + n, 0) };
  });
}

/** How many rows each table holds for the account right now (the same tables the export covers). */
export async function countAccountData(db: Queryable, accountId: string): Promise<{ table: string; rows: number; via: string }[]> {
  const counts: { table: string; rows: number; via: string }[] = [];
  for (const entry of await discoverAccountTables(db)) {
    const [row] = await db.query<{ n: number }>(`select count(*)::int as n from ${quote(entry.table)} where ${entry.where}`, [accountId]);
    counts.push({ table: entry.table, rows: row?.n ?? 0, via: entry.via });
  }
  if (await hasJobsTable(db)) {
    const [row] = await db.query<{ n: number }>(`select count(*)::int as n from jobs where ${JOBS_WHERE}`, [accountId]);
    counts.push({ table: "jobs", rows: row?.n ?? 0, via: "account id in the job payload or key" });
  }
  return counts.sort((a, b) => a.table.localeCompare(b.table));
}
