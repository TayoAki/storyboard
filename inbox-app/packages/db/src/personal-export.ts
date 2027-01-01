import { randomUUID } from "node:crypto";
import { discoverAccountTables, exportAccountData, REDACTED, type AccountExport } from "./account-data";
import type { Db, Queryable } from "./db";
import { listMailboxes } from "./mailboxes";

/**
 * Everything the app holds about a person: the rows that hang from their user,
 * and the full export of every mailbox they own. A shared mailbox that someone
 * else owns is named but not exported: its records are not theirs alone.
 */
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
const HIDDEN = /token|secret|password|api_key|_hash$|_enc$/i;

/** Tables outside the mailboxes with a foreign key to users, found from the live schema so another area's table is covered too. */
export async function discoverPersonTables(db: Queryable): Promise<{ table: string; column: string }[]> {
  const mailbox = new Set((await discoverAccountTables(db)).map((entry) => entry.table));
  const keys = await db.query<{ table: string; column: string }>(
    `select c.conrelid::regclass::text as table, a.attname as column from pg_constraint c
     join pg_class k on k.oid = c.conrelid join pg_namespace n on n.oid = k.relnamespace join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f' and c.confrelid = 'users'::regclass and n.nspname = current_schema() and array_length(c.conkey, 1) = 1 order by 1, 2`,
  );
  return keys.filter((key) => key.table !== "mail_accounts" && !mailbox.has(key.table));
}

export type PersonalExport = {
  format: "inbox-app-personal-export"; version: 1; exportedAt: string;
  person: Record<string, unknown>;
  tables: Record<string, Record<string, unknown>[]>;
  mailboxes: AccountExport[];
  notExported: { email: string; reason: string }[];
  notes: string[];
};

export async function buildPersonalExport(db: Queryable, userId: string, now = new Date()): Promise<PersonalExport | null> {
  const [person] = await db.query("select * from users where id = $1", [userId]);
  if (!person) return null;
  const tables: PersonalExport["tables"] = {};
  // A table can name a person twice (who invited, who came): each row goes in once.
  const named = new Map<string, string[]>();
  for (const { table, column } of await discoverPersonTables(db)) named.set(table, [...(named.get(table) ?? []), column]);
  for (const [table, columns] of named) {
    const rows = await db.query(`select * from ${quote(table)} where ${columns.map((column) => `${quote(column)} = $1`).join(" or ")}`, [userId]);
    const clean = rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value !== null && HIDDEN.test(key) ? REDACTED : value])));
    tables[table] = clean;
  }
  tables.organizations = await db.query("select o.* from organizations o join organization_members m on m.organization_id = o.id where m.user_id = $1 order by o.created_at, o.id", [userId]);
  const mailboxes: AccountExport[] = [];
  const notExported: PersonalExport["notExported"] = [];
  for (const mailbox of await listMailboxes(db, userId)) {
    if (mailbox.role !== "owner") {
      notExported.push({ email: mailbox.email, reason: "Shared with you. Its owner and admins can export it, with what you wrote there." });
      continue;
    }
    const made = await exportAccountData(db, mailbox.id);
    // The file is about this person: the user row of whoever connected a shared mailbox first is left out.
    // The mailbox export hides credentials; fingerprints of them have no place in a file people pass on either.
    if (made) for (const rows of Object.values(made.tables)) for (const row of rows) for (const key of Object.keys(row)) if (key.endsWith("_hash") && row[key] !== null) row[key] = REDACTED;
    if (made) mailboxes.push({ ...made, user: made.user?.id === userId ? made.user : null });
  }
  return {
    format: "inbox-app-personal-export", version: 1, exportedAt: now.toISOString(), person, tables, mailboxes, notExported,
    notes: [
      "Tables are found from the database at export time, so this file covers every feature installed when it was made.",
      `Tokens, keys and their hashes are shown as "${REDACTED}".`,
      "The app keeps no copy of this file. It only notes that one was made.",
    ],
  };
}

export type ExportRecord = { id: string; mailboxes: string[]; tables: number; rows: number; bytes: number; createdAt: Date };

/** Makes the file and notes it in the history. */
export async function makePersonalExport(db: Db, userId: string, now = new Date()): Promise<{ text: string; record: ExportRecord } | null> {
  const data = await buildPersonalExport(db, userId, now);
  if (!data) return null;
  const text = JSON.stringify(data, null, 2);
  const all = [...Object.values(data.tables), ...data.mailboxes.flatMap((mailbox) => Object.values(mailbox.tables))].filter((rows) => rows.length > 0);
  const record: ExportRecord = {
    id: `exp_${randomUUID()}`, mailboxes: data.mailboxes.map((mailbox) => String(mailbox.account.email)), tables: all.length,
    rows: all.reduce((sum, rows) => sum + rows.length, 0), bytes: Buffer.byteLength(text), createdAt: now,
  };
  await db.query("insert into personal_exports (id, user_id, mailbox_emails, tables, rows, bytes, created_at) values ($1, $2, $3, $4, $5, $6, $7)", [record.id, userId, record.mailboxes, record.tables, record.rows, record.bytes, now]);
  return { text, record };
}

export async function listPersonalExports(db: Queryable, userId: string, limit = 50): Promise<ExportRecord[]> {
  const rows = await db.query("select * from personal_exports where user_id = $1 order by created_at desc, id limit $2", [userId, limit]);
  return rows.map((row) => ({ id: row.id, mailboxes: row.mailbox_emails, tables: row.tables, rows: row.rows, bytes: row.bytes, createdAt: row.created_at }));
}
