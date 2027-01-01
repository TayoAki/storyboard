import type { AppWay } from "@app/core";
import type { Db, Queryable } from "../db";
import { enqueue } from "../queue";
import type { AppsClient, CatalogueApp } from "./client";

/** The list of apps, kept here so that looking through it is quick and asks nobody. */
export type App = { slug: string; name: string; description: string; logo: string | null; categories: string[]; way: AppWay; scheme: string | null; managed: boolean; actions: number; /** Can be connected now. An app that needs an operator first is ready once they have set it up. */ ready: boolean; /** The operator's own registered app is used. */ own: boolean };
const APPS = "select a.*, c.own, c.slug is not null as set_up from app_catalog a left join app_auth_configs c on c.slug = a.slug";
const toApp = (row: any): App => ({
  slug: row.slug, name: row.name, description: row.description, logo: row.logo, categories: row.categories, way: row.way, scheme: row.scheme, managed: row.managed, actions: row.actions,
  ready: row.way !== "setup" || row.set_up, own: row.own === true,
});
const FRESH_HOURS = 24;
export const CATALOGUE_JOB = "app-catalogue";

export async function getApp(db: Queryable, slug: string): Promise<App | null> {
  const [row] = await db.query(`${APPS} where a.slug = $1`, [slug]);
  return row ? toApp(row) : null;
}
export type AppSearch = { words?: string; category?: string; way?: AppWay; limit?: number; offset?: number };
/** The best match first: the name itself, a name that begins like it, a name that holds it, then the description. Without words, the most used first. */
export async function searchApps(db: Queryable, { words, category, way, limit = 24, offset = 0 }: AppSearch): Promise<{ apps: App[]; total: number }> {
  const terms = (words ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  const like = terms.map((term) => `%${term.replace(/[\\%_]/g, "\\$&")}%`);
  const where = `($1::text[] = '{}' or lower(a.name || ' ' || a.slug || ' ' || a.description || ' ' || array_to_string(a.categories, ' ')) like all ($1::text[])) and ($2::text is null or $2 = any(a.categories)) and ($3::text is null or a.way = $3)`;
  const args = [like, category ?? null, way ?? null];
  const whole = terms.join(" ");
  const rows = await db.query(
    `${APPS} where ${where} order by case when $4 = '' then 0 when lower(a.name) = $4 or a.slug = $4 then 0 when starts_with(lower(a.name), $4) or $4 = any(a.categories) then 1 when position($4 in lower(a.name)) > 0 then 2 else 3 end, a.rank limit $5 offset $6`,
    [...args, whole, Math.min(100, limit), offset]);
  const [count] = await db.query<{ n: number }>(`select count(*)::int as n from app_catalog a where ${where}`, args);
  return { apps: rows.map(toApp), total: count!.n };
}
export async function catalogueFacts(db: Queryable): Promise<{ total: number; ready: number; listedAt: Date | null; categories: { name: string; apps: number }[] }> {
  const [facts] = await db.query<{ total: number; ready: number; listedAt: Date | null }>(
    `select count(*)::int as total, count(*) filter (where way <> 'setup' or exists (select 1 from app_auth_configs c where c.slug = a.slug))::int as ready, max(listed_at) as "listedAt" from app_catalog a`);
  const categories = await db.query<{ name: string; apps: number }>("select c as name, count(*)::int as apps from app_catalog, unnest(categories) c group by c having count(*) >= 20 order by count(*) desc, c limit 60");
  return { ...facts!, categories };
}
/** How many mailboxes connected each app, for whoever runs the service. */
export const appUse = (db: Queryable) => db.query<{ app: string; n: number }>("select app, count(distinct mail_account_id)::int as n from tool_connections where app is not null group by app");
/** Have the worker fetch the list when it is missing or a day old. At most once in ten minutes, whoever looks. */
export async function refreshCatalogue(db: Queryable, listedAt: Date | null, now = Date.now()): Promise<boolean> {
  if (listedAt && now - listedAt.getTime() < FRESH_HOURS * 3_600_000) return false;
  return enqueue(db, { type: CATALOGUE_JOB, key: `${CATALOGUE_JOB}:${Math.floor(now / 600_000)}`, maxAttempts: 2 });
}
/** Replaces the list. A far shorter one than before is more likely an accident than the truth. */
export async function saveCatalogue(db: Db, apps: CatalogueApp[]): Promise<number> {
  return db.tx(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(hashtext('app_catalog'))");
    const [before] = await tx.query<{ n: number }>("select count(*)::int as n from app_catalog");
    if (!apps.length || apps.length < before!.n / 2) throw new Error(`Composio listed ${apps.length} apps, where there were ${before!.n}. The old list is kept.`);
    await tx.query(
      `insert into app_catalog (slug, name, description, logo, categories, way, scheme, managed, actions, rank, listed_at)
       select x.slug, x.name, x.description, x.logo, array(select jsonb_array_elements_text(x.categories)), x.way, x.scheme, x.managed, x.actions, x.rank, now()
       from jsonb_to_recordset($1::jsonb) as x(slug text, name text, description text, logo text, categories jsonb, way text, scheme text, managed boolean, actions int, rank int)
       on conflict (slug) do update set name = excluded.name, description = excluded.description, logo = excluded.logo, categories = excluded.categories, way = excluded.way, scheme = excluded.scheme, managed = excluded.managed, actions = excluded.actions, rank = excluded.rank, listed_at = excluded.listed_at`,
      [JSON.stringify(apps.map((app, rank) => ({ ...app, rank })))]);
    await tx.query("delete from app_catalog where not (slug = any($1))", [apps.map((app) => app.slug)]);
    return apps.length;
  });
}

/** Our sign-in settings for an app, made the first time somebody connects it. */
export async function signInConfig(db: Queryable, client: AppsClient, app: Pick<App, "slug" | "scheme" | "managed">): Promise<string> {
  const [kept] = await db.query<{ config_id: string }>("select config_id from app_auth_configs where slug = $1", [app.slug]);
  if (kept) return kept.config_id;
  const id = await client.signInSettings(app.slug, app);
  const [row] = await db.query<{ config_id: string }>("insert into app_auth_configs (slug, config_id) values ($1,$2) on conflict (slug) do update set slug = excluded.slug returning config_id", [app.slug, id]);
  return row!.config_id;
}
/** From now on people sign in to this app through the operator's own registered app. Connections that stand are not touched. */
export async function keepOwnConfig(db: Queryable, slug: string, configId: string): Promise<void> {
  await db.query("insert into app_auth_configs (slug, config_id, own) values ($1,$2,true) on conflict (slug) do update set config_id = excluded.config_id, own = true, created_at = now()", [slug, configId]);
}
