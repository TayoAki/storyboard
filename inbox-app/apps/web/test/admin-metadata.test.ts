import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { ADMIN_COLUMNS, adminQuery, ERROR_WORDS, openCustomer, restrict, RETRY_WORDS, type Db } from "@app/db";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as logExport from "@/app/api/admin/log/export/route";
import { ConfirmProvider, ToastProvider } from "@/components/ui";
import { runAs } from "@/lib/auth/context";
import { ACCOUNT, call, OWNER, reset, setupDb, tokenFor, USER } from "./helpers";

/**
 * No answer of the admin area contains text from a mailbox.
 *
 * Every column of every table of the real schema that can hold text gets a
 * text of its own, "MARK_table__column", with joins that work and a row for
 * every state a table knows. Then everything in the area is asked, and the only
 * marks that may come back are those of the columns named in ADMIN_COLUMNS. A
 * column added by a later migration is planted by itself.
 */
let db: Db;
const mark = (table: string, column: string) => `MARK_${table}__${column}`;
const allowed = new Set(Object.entries(ADMIN_COLUMNS).flatMap(([table, columns]) => columns.filter((column): column is string => typeof column === "string").map((column) => mark(table, column))));
const marksIn = (text: string) => [...new Set(text.match(/MARK_[a-z0-9_]+/g) ?? [])];

type ColumnRow = { table_name: string; column_name: string; data_type: string; udt_name: string };
const planted: string[] = [];

/** Fills one copy of a row. `pick` gives real values for columns that only take certain words. */
async function plant(table: string, columns: ColumnRow[], links: Map<string, string>, pick: Record<string, string>, copy: number) {
  const values: unknown[] = [];
  const parts = columns.map((column) => {
    const text = mark(table, column.column_name);
    const target = links.get(`${table}.${column.column_name}`);
    const set = (value: unknown, cast = "") => `$${values.push(value)}${cast}`;
    if (column.data_type === "text" || column.data_type === "character varying") {
      if (target === "mail_accounts.id" || ["mailbox_id", "account_id"].includes(column.column_name)) return set(ACCOUNT);
      if (target === "users.id") return set(USER);
      if (target) return set(mark(...(target.split(".") as [string, string])));
      return set(pick[column.column_name] ?? (copy === 0 || column.column_name !== "id" ? text : `${text}-${copy}`));
    }
    if (column.data_type === "jsonb") return set(JSON.stringify({ text, accountId: ACCOUNT, messageId: text, list: [text] }), "::jsonb");
    if (column.data_type === "json") return set(JSON.stringify({ text }), "::json");
    if (column.udt_name === "_text") return set([text], "::text[]");
    if (/^_(int|float|numeric)/.test(column.udt_name)) return set([1], `::${column.udt_name.slice(1)}[]`);
    if (column.udt_name === "bytea") return set(Buffer.from(text));
    if (column.data_type === "boolean") return "true";
    if (column.data_type.startsWith("timestamp")) return "now()";
    if (column.data_type === "date") return "current_date";
    if (["integer", "bigint", "smallint", "numeric", "double precision", "real"].includes(column.data_type)) return set(column.column_name === "id" ? 1000 + copy : 2);
    throw new Error(`The test cannot fill ${table}.${column.column_name} (${column.data_type}): add its type`);
  });
  await db.query(`insert into ${table} (${columns.map((column) => column.column_name).join(", ")}) values (${parts.join(", ")})`, values);
}

beforeAll(async () => {
  db = await setupDb();
  await reset(db);
  process.env.ADMIN_EMAILS = OWNER;
  const operator = { id: USER, email: OWNER };
  await openCustomer(db, operator, { kind: "mailbox", id: ACCOUNT, reason: "Checking the marks" });
  await openCustomer(db, operator, { kind: "person", id: USER, reason: "Checking the marks" });

  const constraints = await db.query<{ table: string; name: string; type: string; def: string; column: string | null; target: string | null }>(
    `select c.conrelid::regclass::text as table, c.conname as name, c.contype as type, pg_get_constraintdef(c.oid) as def, nullif(c.confrelid, 0)::regclass::text || '.' || (select a.attname from pg_attribute a where a.attrelid = c.confrelid and a.attnum = c.confkey[1]) as target,
       (select a.attname from pg_attribute a where a.attrelid = c.conrelid and a.attnum = c.conkey[1]) as column
     from pg_constraint c join pg_class t on t.oid = c.conrelid where t.relnamespace = 'public'::regnamespace and c.contype in ('c', 'f', 'u', 'p', 'x') order by (c.contype <> 'f')`);
  const links = new Map(constraints.filter((row) => row.type === "f" && row.target).map((row) => [`${row.table}.${row.column}`, row.target!]));
  /** The words a column accepts, from its own check. */
  const words = new Map<string, string[]>();
  for (const row of constraints) if (row.type === "c" && /ANY|=/.test(row.def)) words.set(`${row.table}.${row.column}`, [...row.def.matchAll(/'([a-z_]+)'::text/g)].map((match) => match[1]!));
  for (const row of constraints) await db.query(`alter table ${row.table} drop constraint if exists "${row.name}" cascade`);
  for (const { name } of await db.query<{ name: string }>("select i.indexrelid::regclass::text as name from pg_index i join pg_class c on c.oid = i.indrelid where c.relnamespace = 'public'::regnamespace and i.indisunique")) await db.query(`drop index ${name}`);

  const columns = await db.query<ColumnRow>(
    "select c.table_name, c.column_name, c.data_type, c.udt_name from information_schema.columns c join information_schema.tables t using (table_schema, table_name) where c.table_schema = 'public' and t.table_type = 'BASE TABLE' and c.is_generated = 'NEVER' order by c.table_name, c.ordinal_position");
  const tables = new Map<string, ColumnRow[]>();
  for (const column of columns) tables.set(column.table_name, [...(tables.get(column.table_name) ?? []), column]);
  for (const [table, list] of tables) {
    await db.query(`alter table ${table} disable trigger user`);
    if (table === "schema_migrations") continue;
    const statuses = words.get(`${table}.status`)?.length ? words.get(`${table}.status`)! : ["queued", "running", "done", "dead", "failed", "unknown", "applied", "active", "awaiting_approval"];
    const valid = Object.fromEntries(list.flatMap((column) => (words.get(`${table}.${column.column_name}`)?.[0] ? [[column.column_name, words.get(`${table}.${column.column_name}`)![0]!]] : [])));
    // Every text column marked, even those that only take certain words. (Not in the area's own tables: a page may trust the check on those.)
    await plant(table, list, links, table.startsWith("admin_") ? valid : {}, 0);
    if (list.some((column) => column.column_name === "status")) for (const [index, status] of statuses.entries()) await plant(table, list, links, { ...valid, status }, index + 1);
    else if (Object.keys(valid).length) await plant(table, list, links, valid, 1);
    planted.push(...list.filter((column) => ["text", "character varying", "jsonb"].includes(column.data_type) || column.udt_name === "_text").map((column) => mark(table, column.column_name)));
  }
}, 60_000);
afterAll(async () => { delete process.env.ADMIN_EMAILS; await db.close(); });

const adminDir = fileURLToPath(new URL("../app/admin", import.meta.url));
function* pages(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* pages(path);
    else if (name === "page.tsx") yield path;
  }
}
/** Everything handed to components too: a client component gets its props in the page's source even when it shows none of them. */
function propsOf(node: unknown, seen = new Set<unknown>()): string {
  if (typeof node === "string") return `${node}\n`;
  if (typeof node !== "object" || node === null || seen.has(node)) return "";
  seen.add(node);
  if (node instanceof Date) return "";
  if (isValidElement(node)) return propsOf(node.props, seen);
  return Object.values(node).map((value) => propsOf(value, seen)).join("");
}
const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} } as never;
const Frame = ({ children }: { children: ReactNode }) => createElement(AppRouterContext.Provider, { value: router }, createElement(PathnameContext.Provider, { value: "/admin" }, createElement(ToastProvider, null, createElement(ConfirmProvider, null, children))));

const PARAMS: Record<string, Record<string, string>> = {
  "queue/jobs/[id]": { id: "1004" }, "queue/[type]": { type: mark("jobs", "type") }, "people/[id]": { id: USER }, "mailboxes/[id]": { id: ACCOUNT }, "flags/[key]": { key: "service-announcements" },
  "announcements/[id]": { id: mark("admin_announcements", "id") }, "incidents/[id]": { id: mark("admin_incidents", "id") }, "apps/[slug]": { slug: mark("app_catalog", "slug") },
};

describe("the admin area over a database full of marked text", () => {
  it("planted a mark in every text column of the real schema", async () => {
    expect(planted.length).toBeGreaterThan(400);
    for (const name of ["MARK_decisions__subject", "MARK_decisions__from_email", "MARK_jobs__payload", "MARK_jobs__last_error", "MARK_actions_log__params", "MARK_rules__instructions", "MARK_rules__name", "MARK_sandbox_messages__body", "MARK_sessions__token_hash", "MARK_reply_followups__body"]) expect(planted).toContain(name);
    const [row] = await db.query("select subject, reason from decisions limit 1");
    expect(row.subject).toBe("MARK_decisions__subject");
  });

  const all = [...pages(adminDir)].map((path) => ({ path, name: relative(adminDir, path).replace(/\/?page\.tsx$/, "") }));
  const seen = new Set<string>();
  it.each(all)("page %# shows nothing else", async ({ path, name }) => {
    const { default: Page } = await import(/* @vite-ignore */ path);
    if (name.includes("[") && !PARAMS[name]) throw new Error(`Add a value for ${name} to PARAMS`);
    const element = await runAs(tokenFor("web"), () => Page({ params: Promise.resolve(PARAMS[name] ?? {}), searchParams: Promise.resolve({ days: "90" }) }), "read");
    const text = renderToStaticMarkup(createElement(Frame, null, element)) + propsOf(element);
    expect(text.length).toBeGreaterThan(500);
    expect(marksIn(text).filter((found) => !allowed.has(found))).toEqual([]);
    for (const found of marksIn(text)) seen.add(found);
  });
  it("and did show the marks it may, so the check above looked at real answers", () => {
    for (const name of ["MARK_users__name", "MARK_mail_accounts__provider", "MARK_jobs__type", "MARK_decisions__model", "MARK_actions_log__type", "MARK_rules__kind", "MARK_admin_log__reason"]) expect([...seen], name).toContain(name);
  });

  it("the downloaded log holds nothing else", async () => {
    const result = await call(logExport.GET, { url: "/api/admin/log/export" });
    expect(result.status).toBe(200);
    expect(marksIn(result.text).filter((found) => !allowed.has(found))).toEqual([]);
    expect(marksIn(result.text)).toContain("MARK_admin_log__reason");
  });

  it("reading every listed column whole gives only listed marks, and words for the derived ones", async () => {
    for (const table of Object.keys(ADMIN_COLUMNS).filter((name) => !name.startsWith("pg_"))) {
      const rows = await adminQuery(db, `select t.* from ${table} t`);
      expect(marksIn(JSON.stringify(rows)).filter((found) => !allowed.has(found)), table).toEqual([]);
      for (const row of rows) {
        if (row.error_class) expect(Object.keys(ERROR_WORDS), table).toContain(row.error_class);
        if (row.retry_state) expect(Object.keys(RETRY_WORDS)).toContain(row.retry_state);
      }
    }
  });
});

describe("the list itself", () => {
  it("names no column that can hold text from a mailbox, a secret or a message", () => {
    const bad = /subject|body|payload|params|instruction|condition|token_hash|secret|key|password|snippet|draft|reason|from_|to_email|contact|user_agent|last_error|^error$|label|summary|content|text|question|answer_text|prompt/;
    const own = (table: string) => table.startsWith("admin_") || table.startsWith("pg_") || ["schema_migrations", "help_votes"].includes(table);
    const found = Object.entries(ADMIN_COLUMNS).filter(([table]) => !own(table)).flatMap(([table, columns]) => columns.map((column) => `${table}.${typeof column === "string" ? column : column.as}`)).filter((name) => bad.test(name.split(".")[1]!));
    expect(found).toEqual([]);
    expect(ADMIN_COLUMNS.rules).not.toContain("name");
  });
  it("cannot be got round by the way a query is written", () => {
    for (const sql of [
      "select * from oauth_things", "select * from public.decisions", 'select * from "decisions"', "select j.id from jobs j, sandbox_messages m", "with x as (select 1) select * from x", "select 1; select * from users",
      "select * from users -- x", "select /* x */ 1", "delete from users", "select * from users u join sandbox_messages m on true", "update jobs set status = 'done'", "select query_to_xml('select * from decisions', true, false, '')",
    ]) expect(() => restrict(sql), sql).toThrow(/adminQuery/);
  });
  it("a column that is not listed does not exist", async () => {
    for (const sql of ["select d.subject from decisions d", "select j.payload from jobs j", "select j.last_error from jobs j", "select r.name from rules r", "select s.token_hash from sessions s"]) await expect(adminQuery(db, sql), sql).rejects.toThrow(/does not exist/);
  });
  it("every read in the area goes through it", () => {
    const dir = fileURLToPath(new URL("../../../packages/db/src/admin", import.meta.url));
    const direct: string[] = [];
    for (const name of readdirSync(dir)) {
      if (name === "sample.ts") continue; // writes made-up customers
      const source = readFileSync(join(dir, name), "utf8");
      for (const match of source.matchAll(/\b(?:db|tx)\.query(?:<[^(]*>)?\(\s*[`"]\s*([^`"]{0,90})/g)) {
        const sql = match[1]!.replace(/\s+/g, " ");
        const writesOwn = /^(insert into|update|delete from) admin_/.test(sql) || /^update jobs set status = 'queued'/.test(sql) || /^select (1 from mail_accounts where id|pg_advisory_xact_lock)/.test(sql);
        const readsOwn = /^select .*from admin_/.test(sql) || /^select (input_per|status from admin|message, paused|id, title|f\.enabled)/.test(sql);
        if (!writesOwn && !readsOwn && !/^select email from user_identities/.test(sql)) direct.push(`${name}: ${sql}`);
      }
    }
    expect(direct).toEqual([]);
    // Pages and routes never write SQL of their own.
    for (const path of [...pages(adminDir)]) expect(readFileSync(path, "utf8")).not.toMatch(/\.query[<(]/);
  });
});
