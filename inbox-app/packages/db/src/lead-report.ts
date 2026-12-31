import type { Queryable } from "./db";
import type { StageKind } from "./lead-stages";

/** Where leads come from and what becomes of them. Every figure is about leads that came in during the period. */

export type Money = { currency: string; cents: number }[];
export type SourceLine = { source: string; leads: number; open: number; won: number; lost: number; wonValue: Money; medianDaysToWin: number | null };
export type StageLine = { id: string; name: string; kind: StageKind; now: number; reached: number; medianDays: number | null; value: Money };
export type LeadReport = { total: number; open: number; won: number; lost: number; openValue: Money; wonValue: Money; sources: SourceLine[]; stages: StageLine[]; reasons: { id: string | null; name: string; leads: number }[]; weeks: { start: Date; leads: number; won: number }[]; firstAt: Date | null };

const money = (rows: { currency: string; cents: string | number }[]): Money => rows.map((row) => ({ currency: row.currency, cents: Number(row.cents) })).filter((entry) => entry.cents > 0).sort((a, b) => b.cents - a.cents);
const MONEY = (condition: string) => `coalesce((select jsonb_agg(jsonb_build_object('currency', m.currency, 'cents', m.cents)) from (select currency, sum(value_cents) as cents from picked p where value_cents is not null and ${condition} group by currency) m), '[]')`;

export async function leadReport(db: Queryable, accountId: string, days: number | null): Promise<LeadReport> {
  const params = [accountId, days];
  const PICKED = "with picked as (select l.*, s.kind from leads l join lead_stages s on s.id = l.stage_id where l.mail_account_id = $1 and ($2::int is null or l.created_at >= now() - make_interval(days => $2)))";
  const MEDIAN = "percentile_cont(0.5) within group (order by extract(epoch from closed_at - created_at) / 86400) filter (where kind = 'won')";
  const [sum] = await db.query(`${PICKED} select count(*)::int as total, count(*) filter (where kind = 'open')::int as open, count(*) filter (where kind = 'won')::int as won, count(*) filter (where kind = 'lost')::int as lost, min(created_at) as first_at,
    ${MONEY("p.kind = 'open'")} as open_value, ${MONEY("p.kind = 'won'")} as won_value from picked`, params);
  const sources = await db.query(`${PICKED} select o.source, count(*)::int as leads, count(*) filter (where kind = 'open')::int as open, count(*) filter (where kind = 'won')::int as won, count(*) filter (where kind = 'lost')::int as lost, ${MEDIAN} as days,
    ${MONEY("p.kind = 'won' and p.source = o.source")} as won_value from picked o group by o.source order by count(*) desc, o.source`, params);
  // How long each stage took comes from the history: from the move into it until the move out of it.
  const stages = await db.query(`${PICKED}, moves as (
      select e.lead_id, e.detail->>'to' as stage_id, e.at, lead(e.at) over (partition by e.lead_id order by e.at, e.id) as left_at from people_events e join picked on picked.id = e.lead_id where e.mail_account_id = $1 and e.kind in ('lead_created', 'stage')
    ) select s.id, s.name, s.kind, (select count(*)::int from picked where stage_id = s.id) as now, (select count(distinct lead_id)::int from moves where stage_id = s.id) as reached,
      (select percentile_cont(0.5) within group (order by extract(epoch from left_at - at) / 86400) from moves where stage_id = s.id and left_at is not null) as days, ${MONEY("p.stage_id = s.id")} as value
    from lead_stages s where s.mail_account_id = $1 order by s.position`, params);
  const reasons = await db.query(`${PICKED} select r.id, coalesce(r.name, 'No reason given') as name, count(*)::int as leads from picked left join lead_lost_reasons r on r.id = picked.lost_reason_id where kind = 'lost' group by r.id, r.name order by count(*) desc, 2`, params);
  const weeks = await db.query(`${PICKED} select w.start, count(picked.id)::int as leads, count(picked.id) filter (where kind = 'won')::int as won
    from generate_series(date_trunc('week', now()) - make_interval(weeks => least(26, greatest(4, coalesce($2, 180) / 7)) - 1), date_trunc('week', now()), interval '1 week') as w(start)
    left join picked on picked.created_at >= w.start and picked.created_at < w.start + interval '1 week' group by w.start order by w.start`, params);
  const number = (value: unknown) => (value === null || value === undefined ? null : Math.round(Number(value) * 10) / 10);
  return {
    total: sum.total, open: sum.open, won: sum.won, lost: sum.lost, firstAt: sum.first_at, openValue: money(sum.open_value), wonValue: money(sum.won_value),
    sources: sources.map((row) => ({ source: row.source, leads: row.leads, open: row.open, won: row.won, lost: row.lost, wonValue: money(row.won_value), medianDaysToWin: number(row.days) })),
    stages: stages.map((row) => ({ id: row.id, name: row.name, kind: row.kind, now: row.now, reached: row.reached, medianDays: number(row.days), value: money(row.value) })),
    reasons: reasons.map((row) => ({ id: row.id, name: row.name, leads: row.leads })),
    weeks: weeks.map((row) => ({ start: row.start, leads: row.leads, won: row.won })),
  };
}
