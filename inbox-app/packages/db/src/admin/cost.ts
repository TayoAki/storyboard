import type { Db, Queryable } from "../db";
import { tokenCost } from "../usage";
import { adminQuery } from "./columns";
import { logAdmin, notFoundResult, type AdminResult, type Operator } from "./log";

/** Every AI call the app records, whichever feature made it. */
const USE = `
  select d.mail_account_id, d.created_at, d.model, d.tokens_in, d.tokens_out, 'Rules' as feature from decisions d where d.model is not null
  union all select r.mail_account_id, r.created_at, r.model, r.tokens_in, r.tokens_out, 'Writing rules' from rule_drafts r where r.model is not null
  union all select t.mail_account_id, m.created_at, m.model, m.tokens_in, m.tokens_out, 'Assistant' from assistant_messages m join assistant_threads t on t.id = m.thread_id where m.model is not null
  union all select f.mail_account_id, f.created_at, f.model, f.tokens_in, f.tokens_out, 'Follow-up drafts' from reply_followups f where f.model is not null
  union all select l.mail_account_id, l.created_at, x.model, x.tokens_in, x.tokens_out, 'Test lab' from lab_results x join lab_runs l on l.id = x.run_id where x.model is not null
  union all select p.mail_account_id, p.created_at, p.model, p.tokens_in, p.tokens_out, 'Drafting' from drafting_playground_runs p where p.model is not null
  union all select s.mail_account_id, s.created_at, s.model, s.tokens_in, s.tokens_out, 'Writing style' from style_learning_runs s where s.model is not null
  union all select c.mail_account_id, c.created_at, c.model, c.tokens_in, c.tokens_out, 'Categories' from category_runs c where c.model is not null
  union all select j.mail_account_id, j.created_at, j.model, j.tokens_in, j.tokens_out, 'Projects' from project_runs j where j.model is not null
  union all select h.mail_account_id, h.created_at, h.model, h.tokens_in, h.tokens_out, 'Attachments' from drive_checks h
  union all select e.mail_account_id, y.created_at, e.model, y.tokens_in, y.tokens_out, 'Evaluations' from eval_case_results y join eval_runs e on e.id = y.run_id
  union all select g.mail_account_id, g.created_at, g.model, g.tokens_in, g.tokens_out, 'Translations' from mail_translations g where g.model is not null
  union all select k.mail_account_id, k.created_at, k.model, k.tokens_in, k.tokens_out, 'Connected tools' from tool_calls k where k.model is not null
  union all select b.mail_account_id, b.created_at, b.model, b.tokens_in, b.tokens_out, 'Meetings' from meeting_briefs b where b.model is not null
  union all select r.mail_account_id, coalesce(r.ended_at, r.created_at), r.model, r.tokens_in, r.tokens_out, 'Meeting notes' from meeting_recordings r where r.model is not null
  union all select q.mail_account_id, q.created_at, q.model, q.tokens_in, q.tokens_out, 'Task suggestions' from task_checks q where q.model is not null
  union all select w.mail_account_id, w.created_at, w.model, w.tokens_in, w.tokens_out, 'Assistant' from companion_turns w where w.model is not null
  union all select v.mail_account_id, v.created_at, v.model, v.tokens_in, v.tokens_out, 'Web browsing' from browser_steps v where v.model is not null`;

export type ServicePrice = { model: string; inputPerMillion: number; outputPerMillion: number };
export type CostLine = { calls: number; tokensIn: number; tokensOut: number; /** US dollars. Null when no model in it has a price. */ cost: number | null; /** False when part of it has no price. */ complete: boolean };
export type ServiceCost = {
  total: CostLine;
  models: (CostLine & { model: string; price: ServicePrice | null })[];
  features: (CostLine & { name: string })[];
  mailboxes: (CostLine & { mailboxId: string })[];
  days: { day: string; tokens: number; cost: number | null }[];
  prices: ServicePrice[];
  /** What the notetaker has listened to. Paid to Recall.ai by the hour, not by tokens. */
  notetaker: { calls: number; seconds: number };
};

type Row = { day: string; model: string; feature: string; mail_account_id: string; calls: number; tokens_in: number; tokens_out: number };

export async function servicePrices(db: Queryable): Promise<ServicePrice[]> {
  const rows = await adminQuery(db, "select p.model, p.input_per_million::float8 as i, p.output_per_million::float8 as o from admin_model_prices p order by p.model");
  return rows.map((row) => ({ model: row.model, inputPerMillion: row.i, outputPerMillion: row.o }));
}

/** AI use across all mailboxes. Money only where the operator gave a price; nothing is guessed. Days are UTC. */
export async function serviceCost(db: Queryable, days: number): Promise<ServiceCost> {
  const [rows, prices, calendar, [calls]] = await Promise.all([
    adminQuery<Row>(
      db,
      `select to_char(u.created_at at time zone 'UTC', 'YYYY-MM-DD') as day, u.model, u.feature, u.mail_account_id, count(*)::int as calls,
         coalesce(sum(u.tokens_in), 0)::float8 as tokens_in, coalesce(sum(u.tokens_out), 0)::float8 as tokens_out
       from (${USE}) u where (u.created_at at time zone 'UTC')::date > (now() at time zone 'UTC')::date - $1::int group by 1, 2, 3, 4`,
      [days],
    ),
    servicePrices(db),
    adminQuery<{ day: string }>(db, "select to_char(g.d, 'YYYY-MM-DD') as day from generate_series((now() at time zone 'UTC')::date - ($1::int - 1), (now() at time zone 'UTC')::date, interval '1 day') g(d)", [days]),
    adminQuery<{ calls: number; seconds: number }>(db, "select count(*)::int as calls, coalesce(sum(v.seconds), 0)::int as seconds from notetaker_visits v where v.seconds > 0 and (v.starts_at at time zone 'UTC')::date > (now() at time zone 'UTC')::date - $1::int", [days]),
  ]);
  const priceOf = new Map(prices.map((price) => [price.model, price]));
  const line = (part: Row[]): CostLine => {
    const priced = part.filter((row) => priceOf.has(row.model));
    return {
      calls: part.reduce((sum, row) => sum + row.calls, 0), tokensIn: part.reduce((sum, row) => sum + row.tokens_in, 0), tokensOut: part.reduce((sum, row) => sum + row.tokens_out, 0),
      cost: priced.length ? priced.reduce((sum, row) => sum + tokenCost(priceOf.get(row.model)!, row.tokens_in, row.tokens_out), 0) : null, complete: priced.length === part.length,
    };
  };
  const group = (key: "model" | "feature" | "mail_account_id" | "day") => {
    const groups = new Map<string, Row[]>();
    for (const row of rows) groups.set(row[key], [...(groups.get(row[key]) ?? []), row]);
    return groups;
  };
  const by = (key: "model" | "feature" | "mail_account_id") => [...group(key)].map(([name, part]) => ({ name, ...line(part) })).sort((a, b) => b.tokensIn + b.tokensOut - a.tokensIn - a.tokensOut);
  const perDay = group("day");
  return {
    total: line(rows), prices, notetaker: calls ?? { calls: 0, seconds: 0 },
    models: by("model").map(({ name, ...rest }) => ({ model: name, price: priceOf.get(name) ?? null, ...rest })),
    features: by("feature"),
    mailboxes: by("mail_account_id").slice(0, 20).map(({ name, ...rest }) => ({ mailboxId: name, ...rest })),
    days: calendar.map(({ day }) => {
      const sum = line(perDay.get(day) ?? []);
      return { day, tokens: sum.tokensIn + sum.tokensOut, cost: sum.cost };
    }),
  };
}

export async function setServicePrice(db: Db, by: Operator, price: ServicePrice, reason: string): Promise<AdminResult> {
  return db.tx(async (tx) => {
    const [before] = await tx.query("select input_per_million::float8 as i, output_per_million::float8 as o from admin_model_prices where model = $1 for update", [price.model]);
    if (before && before.i === price.inputPerMillion && before.o === price.outputPerMillion) return { ok: true as const, already: true };
    await tx.query(
      `insert into admin_model_prices (model, input_per_million, output_per_million) values ($1, $2, $3)
       on conflict (model) do update set input_per_million = excluded.input_per_million, output_per_million = excluded.output_per_million, updated_at = now()`,
      [price.model, price.inputPerMillion, price.outputPerMillion],
    );
    await logAdmin(tx, by, { action: "price_set", targetKind: "price", targetId: price.model, reason, detail: { before: before ? { in: before.i, out: before.o } : null, after: { in: price.inputPerMillion, out: price.outputPerMillion } } });
    return { ok: true as const };
  });
}
export async function removeServicePrice(db: Db, by: Operator, model: string, reason: string): Promise<AdminResult> {
  return db.tx(async (tx) => {
    const [gone] = await tx.query("delete from admin_model_prices where model = $1 returning input_per_million::float8 as i, output_per_million::float8 as o", [model]);
    if (!gone) return notFoundResult("price");
    await logAdmin(tx, by, { action: "price_removed", targetKind: "price", targetId: model, reason, detail: { before: { in: gone.i, out: gone.o } } });
    return { ok: true as const };
  });
}
