import type { CategorySource } from "@app/core";
import { getCategory, listCategories, rulesUsingCategory, type Category, type CategoryUse } from "./categories";
import type { Queryable } from "./db";

/** What the category screens show. Read-only. */

export type CategoryRow = Category & { senders: number; recent: number; total: number };
export type CategoryOverview = { categories: CategoryRow[]; uncategorised: { senders: number; recent: number }; recentTotal: number; openSuggestions: number };

const RECENT = "received_at >= now() - interval '30 days'";

/** Every category with its senders and mail. Share of mail is `recent / recentTotal`, over the last 30 days. */
export async function categoryOverview(db: Queryable, accountId: string): Promise<CategoryOverview> {
  const categories = await listCategories(db, accountId);
  const rows = await db.query(
    `select a.category_id, count(*)::int as senders, coalesce(sum(s.message_count), 0)::int as total, coalesce(sum(m.recent), 0)::int as recent
     from senders s left join sender_category_assignments a on a.sender_id = s.id
     left join (select sender_id, count(*) as recent from sender_messages where mail_account_id = $1 and ${RECENT} group by 1) m on m.sender_id = s.id
     where s.mail_account_id = $1 group by 1`,
    [accountId],
  );
  const of = (id: string | null) => rows.find((row) => row.category_id === id);
  const [open] = await db.query<{ n: number }>("select count(*)::int as n from sender_category_suggestions where mail_account_id = $1 and status = 'open'", [accountId]);
  return {
    categories: categories.map((category) => ({ ...category, senders: of(category.id)?.senders ?? 0, recent: of(category.id)?.recent ?? 0, total: of(category.id)?.total ?? 0 })),
    uncategorised: { senders: of(null)?.senders ?? 0, recent: of(null)?.recent ?? 0 },
    recentTotal: rows.reduce((sum, row) => sum + row.recent, 0),
    openSuggestions: open!.n,
  };
}

export type CategoryMember = { id: string; email: string; name: string | null; total: number; recent: number; lastSeenAt: Date; source: CategorySource; ruleName: string | null; confidence: number | null; assignedAt: Date };
export type CategoryDetail = { category: Category; members: CategoryMember[]; weeks: { start: Date; count: number }[]; rules: CategoryUse[]; recent: number; recentTotal: number };

export async function getCategoryDetail(db: Queryable, accountId: string, id: string): Promise<CategoryDetail | null> {
  const category = await getCategory(db, accountId, id);
  if (!category) return null;
  const members = await db.query(
    `select s.id, s.email, s.name, s.message_count, s.last_seen_at, a.source, a.confidence, a.assigned_at, r.name as rule_name,
       (select count(*)::int from sender_messages m where m.sender_id = s.id and m.${RECENT}) as recent
     from sender_category_assignments a join senders s on s.id = a.sender_id left join rules r on r.id = a.rule_id
     where a.category_id = $1 order by s.message_count desc, s.email limit 2000`,
    [id],
  );
  const weeks = await db.query<{ start: Date; count: number }>(
    `select w.start, count(m.message_id)::int as count
     from generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '1 week') as w(start)
     left join (select m.message_id, m.received_at from sender_messages m join sender_category_assignments a on a.sender_id = m.sender_id where a.category_id = $1) m
       on m.received_at >= w.start and m.received_at < w.start + interval '1 week'
     group by w.start order by w.start`,
    [id],
  );
  const [all] = await db.query<{ n: number }>(`select count(*)::int as n from sender_messages where mail_account_id = $1 and ${RECENT}`, [accountId]);
  return {
    category, weeks, rules: await rulesUsingCategory(db, accountId, category.name), recentTotal: all!.n,
    recent: members.reduce((sum, row) => sum + row.recent, 0),
    members: members.map((row) => ({
      id: row.id, email: row.email, name: row.name, total: row.message_count, recent: row.recent, lastSeenAt: row.last_seen_at,
      source: row.source, ruleName: row.rule_name, confidence: row.confidence, assignedAt: row.assigned_at,
    })),
  };
}

export type CategoryHistoryEntry = {
  id: string; kind: string; senderId: string | null; senderEmail: string | null; before: string | null; after: string | null;
  source: CategorySource; ruleName: string | null; runId: string | null; affected: number | null; at: Date;
};

/** Newest first. `about` narrows it to changes to senders or to the list itself. */
export async function categoryHistory(
  db: Queryable, accountId: string, opts: { page?: number; pageSize?: number; senderId?: string; source?: CategorySource; about?: "senders" | "list" } = {},
): Promise<{ entries: CategoryHistoryEntry[]; total: number }> {
  const size = Math.min(200, Math.max(1, opts.pageSize ?? 50));
  const args: unknown[] = [accountId];
  const where = ["mail_account_id = $1"];
  if (opts.senderId) where.push(`sender_id = $${args.push(opts.senderId)}`);
  if (opts.source) where.push(`source = $${args.push(opts.source)}`);
  if (opts.about) where.push(`kind ${opts.about === "list" ? "" : "not "}in ('created', 'edited', 'renamed', 'merged', 'deleted')`);
  const [count] = await db.query<{ n: number }>(`select count(*)::int as n from sender_category_history where ${where.join(" and ")}`, args);
  const rows = await db.query(
    `select * from sender_category_history where ${where.join(" and ")} order by id desc limit ${size} offset ${Math.max(0, (Math.max(1, opts.page ?? 1) - 1) * size)}`,
    args,
  );
  return {
    total: count!.n,
    entries: rows.map((row) => ({
      id: row.id, kind: row.kind, senderId: row.sender_id, senderEmail: row.sender_email, before: row.before_name, after: row.after_name,
      source: row.source, ruleName: row.rule_name, runId: row.run_id, affected: row.affected, at: row.created_at,
    })),
  };
}
