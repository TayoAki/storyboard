import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createDb, type Db } from "./db";

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

export async function migrate(db: Db): Promise<string[]> {
  await db.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
  const done = new Set((await db.query<{ name: string }>("select name from schema_migrations")).map((row) => row.name));
  const applied: string[] = [];
  for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
    if (done.has(file)) continue;
    const sql = readFileSync(join(migrationsDir, file), "utf8");
    await db.tx(async (tx) => {
      await tx.query(sql);
      await tx.query("insert into schema_migrations (name) values ($1)", [file]);
    });
    applied.push(file);
  }
  return applied;
}

/**
 * Empty a test database. PostgreSQL locks everything a statement drops until
 * it ends, and that room is shared by every database on the server, so
 * dropping the whole schema at once makes test runs side by side fail with
 * "out of shared memory". A few tables at a time does not.
 */
export async function clearTestSchema(db: Db): Promise<void> {
  const [{ name } = { name: "" }] = await db.query<{ name: string }>("select current_database() as name");
  if (!name.includes("test")) throw new Error(`${name} is not a test database, so it was not emptied.`);
  const tables = (await db.query<{ t: string }>("select quote_ident(tablename) as t from pg_tables where schemaname = 'public'")).map((row) => `public.${row.t}`);
  for (let at = 0; at < tables.length; at += 15) await db.query(`drop table if exists ${tables.slice(at, at + 15).join(", ")} cascade`);
  await db.query("drop schema public cascade; create schema public;");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const db = createDb();
  const applied = await migrate(db);
  console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date");
  await db.close();
}
