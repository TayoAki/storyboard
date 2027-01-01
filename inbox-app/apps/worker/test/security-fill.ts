import { randomUUID } from "node:crypto";
import type { Db } from "@app/db";

/**
 * Puts a row for one person into every table of the real schema that can hold
 * one, so a test can prove that nothing of theirs is left. Every free text
 * carries the person's mark. Tables and columns are read from the database, so
 * a table another feature adds is filled and checked without being named here.
 */
type Column = { table: string; column: string; type: string; notNull: boolean; hasDefault: boolean; generated: boolean };
type Key = { table: string; column: string; parent: string; parentColumn: string };
type Schema = { columns: Map<string, Column[]>; keys: Key[]; checks: Map<string, string[]> };

/**
 * No row in these belongs to a person: the migration list, anonymous counts, ids at
 * Stripe (billing_events, billing_endings), and
 * the operator's records about the service. Those can name somebody; migration 351
 * takes the name out, which admin-forget.test.ts proves.
 */
export const NOT_PERSONAL = ["schema_migrations", "help_votes", "billing_events", "billing_endings", "admin_log", "admin_workers", "admin_flags", "admin_announcements", "admin_incidents", "admin_incident_notes", "admin_model_prices", "admin_mailbox_pauses", "app_catalog", "app_auth_configs", "slack_events"];
const quote = (name: string) => `"${name}"`;

export async function readSchema(db: Db): Promise<Schema> {
  const columns = new Map<string, Column[]>();
  for (const row of await db.query<Column>(
    `select c.relname as table, a.attname as column, format_type(a.atttypid, a.atttypmod) as type, a.attnotnull as "notNull", a.atthasdef as "hasDefault", a.attgenerated <> '' or a.attidentity <> '' as generated
     from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped order by c.relname, a.attnum`,
  )) columns.set(row.table, [...(columns.get(row.table) ?? []), row]);
  const keys = await db.query<Key>(
    `select k.conrelid::regclass::text as table, a.attname as column, k.confrelid::regclass::text as parent, p.attname as "parentColumn"
     from pg_constraint k cross join lateral unnest(k.conkey, k.confkey) as pair(mine, theirs)
       join pg_attribute a on a.attrelid = k.conrelid and a.attnum = pair.mine join pg_attribute p on p.attrelid = k.confrelid and p.attnum = pair.theirs
     where k.contype = 'f' and k.connamespace = 'public'::regnamespace`,
  );
  const checks = new Map<string, string[]>();
  for (const row of await db.query<{ table: string; text: string }>("select conrelid::regclass::text as table, pg_get_constraintdef(oid) as text from pg_constraint where contype = 'c' and connamespace = 'public'::regnamespace")) checks.set(row.table, [...(checks.get(row.table) ?? []), row.text]);
  return { columns, keys, checks };
}

/** Values to try for a column, best first. */
function candidates(column: Column, checks: string[], mark: string): unknown[] {
  const about = checks.filter((text) => new RegExp(`\\b${column.column}\\b`).test(text));
  const listed = about.flatMap((text) => [...text.matchAll(/'([^']*)'::text/g)].map((match) => match[1]!));
  // "left"(id, 4) = 'sub_': an id another service gave, known by its beginning. Its own for every row, and without the mark: it is not a word about the person.
  const beginnings = about.flatMap((text) => [...text.matchAll(/"left"\((\w+), \d+\) = '([^']*)'::text/g)].filter((match) => match[1] === column.column).map((match) => match[2]!));
  if (beginnings.length) return [`${beginnings[0]}${randomUUID().replace(/-/g, "")}`];
  if (/^(text|character varying.*)\[\]$/.test(column.type)) return listed.length ? [[listed[0]]] : [[mark]];
  if (/^text|^character/.test(column.type)) return listed.length ? [...new Set(listed)] : [mark];
  if (/^json/.test(column.type)) return [JSON.stringify({ about: mark })];
  if (/\[\]$/.test(column.type)) return ["{}"];
  if (/int|numeric|real|double/.test(column.type)) return about.length ? [30, 1, 0, 60] : [1];
  if (column.type === "boolean") return [false, true];
  if (/^timestamp|^date/.test(column.type)) return [new Date(Date.now() + (column.column === "ends_at" ? 3_600_000 : 0))] /* a time span ends after it starts */;
  if (column.type === "bytea") return [Buffer.from(mark)];
  return [null];
}

/** Fills what it can and returns the tables it could not, with the reason. */
export async function fillEverything(db: Db, person: { userId: string; mailboxId: string; mark: string }): Promise<{ filled: string[]; missed: Record<string, string> }> {
  const { columns, keys, checks } = await readSchema(db);
  const missed: Record<string, string> = {};
  const parents = new Map<string, Record<string, unknown>>();
  parents.set("users", (await db.query("select * from users where id = $1", [person.userId]))[0]);
  parents.set("mail_accounts", (await db.query("select * from mail_accounts where id = $1", [person.mailboxId]))[0]);
  const todo = new Set([...columns.keys()].filter((table) => !NOT_PERSONAL.includes(table) && !parents.has(table)));

  for (let progress = true; progress; ) {
    progress = false;
    for (const table of [...todo]) {
      // A locked rule cannot be put in a set, so the lock comes after.
      if (table === "team_rule_locks" && todo.has("rule_set_rules")) continue;
      const own = keys.filter((key) => key.table === table && key.parent !== table);
      const usable = columns.get(table)!.filter((column) => !column.generated);
      const waiting = own.find((key) => !parents.has(key.parent));
      if (waiting) {
        missed[table] = `waits for ${waiting.parent}`;
        continue;
      }
      const values = new Map<string, unknown[]>();
      for (const column of usable) {
        const key = own.find((entry) => entry.column === column.column);
        if (key) values.set(column.column, [parents.get(key.parent)![key.parentColumn]]);
        else if (keys.some((entry) => entry.table === table && entry.column === column.column)) continue; // points at its own table
        else if (/^(mailbox_id|selected_mailbox_id)$/.test(column.column)) values.set(column.column, [person.mailboxId]);
        else if (/(^|_)user_id$|^requested_by$/.test(column.column)) values.set(column.column, [person.userId]);
        // Free text is filled even when it may be empty, so the scan below has something to find.
        else if (!column.hasDefault && (column.notNull || column.type === "text" || column.type === "jsonb")) values.set(column.column, candidates(column, checks.get(table) ?? [], `${person.mark}_${table}`));
      }
      // Jobs have no foreign key: every one about a mailbox names it in its payload.
      if (table === "jobs") values.set("payload", [JSON.stringify({ accountId: person.mailboxId, about: person.mark })]);
      const row = await tryInsert(db, table, values, usable);
      if (typeof row === "string") missed[table] = row;
      else {
        parents.set(table, row);
        delete missed[table];
        todo.delete(table);
        progress = true;
      }
    }
  }
  return { filled: [...parents.keys()], missed };
}

async function tryInsert(db: Db, table: string, values: Map<string, unknown[]>, columns: Column[]): Promise<Record<string, unknown> | string> {
  let last = "";
  const required = (name: string) => columns.find((column) => column.column === name)!.notNull;
  // First as full as possible, then only with what is required, then with one parent only: a note belongs to a person or to a lead, not to both.
  const ways = [() => true, (name: string) => required(name) || /_id$/.test(name), ...[...values.keys()].filter((name) => /_id$/.test(name) && !required(name)).map((only) => (name: string) => !/_id$/.test(name) || required(name) || name === only)];
  for (const wanted of ways) {
    const names = [...values.keys()].filter(wanted);
    const widest = Math.max(1, ...names.map((name) => values.get(name)!.length));
    for (let turn = 0; turn < widest; turn++) {
      const picked = names.map((name) => values.get(name)![turn % values.get(name)!.length]);
      try {
        const rows = await db.query(`insert into ${quote(table)} (${names.map(quote).join(", ")}) values (${names.map((_, i) => `$${i + 1}`).join(", ")}) returning *`, picked);
        if (rows[0]) return rows[0];
        last = "a trigger left the row out";
      } catch (error) {
        last = error instanceof Error ? error.message : String(error);
        if (!/duplicate key/.test(last)) continue;
        // A trigger had written this person's row already.
        const mine = ["mail_account_id", "mailbox_id", "user_id"].find((name) => values.has(name));
        const [held] = mine ? await db.query(`select * from ${quote(table)} where ${mine} = $1 limit 1`, [values.get(mine)![0]]) : [];
        if (held) return held;
      }
    }
  }
  return last;
}

/** Every table that still holds one of the texts anywhere, with one of the rows. */
export async function findText(db: Db, texts: string[]): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for (const table of (await readSchema(db)).columns.keys()) {
    const rows = await db.query<{ row: string }>(`select t::text as row from ${quote(table)} t where exists (select 1 from unnest($1::text[]) x where position(x in t::text) > 0) limit 1`, [texts]);
    if (rows[0]) found[table] = rows[0].row.slice(0, 300);
  }
  return found;
}

export async function countRows(db: Db): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of (await readSchema(db)).columns.keys()) counts[table] = (await db.query<{ n: number }>(`select count(*)::int as n from ${quote(table)}`))[0]!.n;
  return counts;
}
