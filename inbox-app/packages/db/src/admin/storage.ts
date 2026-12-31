import type { Queryable } from "../db";
import { adminQuery } from "./columns";

export type TableSize = { name: string; bytes: number; index_bytes: number; rows: number; dead_rows: number; cleaned_at: Date | null };
export type Storage = { bytes: number; tables: TableSize[]; connections: number; busy: number; longest_seconds: number; done_jobs: number };

/** PostgreSQL's own figures. Row counts are its estimates, not a count. */
export async function databaseStorage(db: Queryable): Promise<Storage> {
  const [tables, [whole]] = await Promise.all([
    adminQuery<TableSize>(
      db,
      `select t.relname as name, pg_total_relation_size(t.relid)::float8 as bytes, pg_indexes_size(t.relid)::float8 as index_bytes, t.n_live_tup::float8 as rows, t.n_dead_tup::float8 as dead_rows,
         greatest(t.last_vacuum, t.last_autovacuum) as cleaned_at
       from pg_stat_user_tables t order by bytes desc, name`,
    ),
    adminQuery(
      db,
      `select pg_database_size(current_database())::float8 as bytes, (select count(*) from jobs j where j.status = 'done')::int as done_jobs,
         count(*)::int as connections, count(*) filter (where s.state = 'active')::int as busy, coalesce(max(extract(epoch from now() - s.xact_start)), 0)::int as longest_seconds
       from pg_stat_activity s where s.datname = current_database()`,
    ),
  ]);
  return { ...(whole as Omit<Storage, "tables">), tables };
}

export type MigrationRow = { name: string; applied_at: Date | null; /** False when a running worker's copy of the code does not know it. */ known: boolean };
/** Applied migrations beside the files the newest worker came with. `compared` is false when no worker has reported yet. */
export async function migrationState(db: Queryable): Promise<{ rows: MigrationRow[]; missing: number; compared: boolean }> {
  const [applied, [worker]] = await Promise.all([
    adminQuery<{ name: string; applied_at: Date }>(db, "select m.name, m.applied_at from schema_migrations m order by m.name desc"),
    adminQuery<{ migrations: string[] }>(db, "select w.migrations from admin_workers w where cardinality(w.migrations) > 0 order by (w.stopped_at is null) desc, w.started_at desc limit 1"),
  ]);
  const files = worker?.migrations ?? [];
  const names = new Set(applied.map((row) => row.name));
  const waiting = files.filter((name) => !names.has(name)).map((name) => ({ name, applied_at: null, known: true }));
  return { rows: [...waiting.reverse(), ...applied.map((row) => ({ ...row, known: files.length === 0 || files.includes(row.name) }))], missing: waiting.length, compared: files.length > 0 };
}
