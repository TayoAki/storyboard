import { isEmptyFilter, SANDBOX_FILES_HEADER, type SandboxMessage, type SandboxStore, type ThreadFilter, type ThreadPageQuery } from "@app/mail";
import type { Queryable } from "./db";

/**
 * One page of the sandbox's conversations, chosen in SQL. `pageInMemory` in
 * @app/mail says what the answer has to be; apps/worker/test/sandbox-paging.test.ts
 * holds the two equal on generated mail.
 *
 * Details that make them equal: JavaScript keeps milliseconds where Postgres
 * keeps microseconds, so times are cut to milliseconds before they are
 * compared; lower case is Unicode's own (ICU), not that of the database's
 * locale; ids are ordered byte by byte.
 */
const low = (column: string) => `lower(${column} collate "und-x-icu")`;
const holds = (column: string, param: string) => `strpos(${low(column)}, ${param}) > 0`;
const EVERY_RECIPIENT = "(case when cardinality(coalesce(m.to_emails, '{}')) > 0 then m.to_emails else array[m.to_email] end || coalesce(m.cc, '{}'))";
const FILES = `case when m.headers ? '${SANDBOX_FILES_HEADER}' then (m.headers->>'${SANDBOX_FILES_HEADER}')::jsonb else '[]'::jsonb end`;
const SIZE = `(octet_length(m.body) + (select coalesce(sum((f->>'size')::bigint), 0) from jsonb_array_elements(${FILES}) f))`;

type Bind = (value: unknown) => string;
const words = (list: string[] | undefined) => (list ?? []).map((entry) => entry.trim().toLowerCase()).filter(Boolean);

/** One message meets every condition. Mirrors `messageMeets`. */
function meets(filter: ThreadFilter, bind: Bind): string {
  const all: string[] = [];
  const from = words(filter.from);
  const to = words(filter.to);
  if (from.length > 0) all.push(`exists (select 1 from unnest(${bind(from)}::text[]) p where ${holds("m.from_email", "p")} or ${holds("coalesce(m.from_name, '')", "p")})`);
  if (to.length > 0) all.push(`exists (select 1 from unnest(${bind(to)}::text[]) p, unnest(${EVERY_RECIPIENT}) r where ${holds("r", "p")})`);
  if (filter.subject?.trim()) all.push(holds("m.subject", `${bind(filter.subject.trim().toLowerCase())}::text`));
  if (filter.after) all.push(`m.created_at >= ${bind(filter.after)}::timestamptz`);
  if (filter.before) all.push(`m.created_at < ${bind(filter.before)}::timestamptz`);
  if (filter.label) all.push(`${bind(filter.label)}::text = any(m.labels)`);
  if (filter.hasAttachment) all.push(`jsonb_array_length(${FILES}) > 0`);
  if (filter.minSize) all.push(`${SIZE} >= ${bind(Math.ceil(filter.minSize))}::bigint`);
  if (filter.unread) all.push("(m.kind = 'inbound' and not m.is_read)");
  if (filter.starred) all.push("m.starred");
  return all.length > 0 ? `(${all.join(" and ")})` : "true";
}

const IN_INBOX = "bool_or(m.kind = 'inbound' and not m.archived)";
const VIEW: Record<ThreadPageQuery["view"], string> = {
  inbox: IN_INBOX,
  archived: `(bool_or(m.kind = 'inbound') and not ${IN_INBOX})`,
  sent: "bool_or(m.kind = 'sent')",
  drafts: "bool_or(m.kind = 'draft')",
  starred: "bool_or(m.starred)",
  trash: "true",
  all: "true",
};

export function sandboxThreadPaging(db: Queryable, accountId: string, listed: (row: any) => SandboxMessage): Pick<SandboxStore, "pageThreads" | "labels" | "html"> {
  return {
    async pageThreads({ view, label, query, filter, exclude, after, limit }) {
      const params: unknown[] = [accountId];
      const bind: Bind = (value) => `$${params.push(value)}`;
      const having = [VIEW[view]];
      const here = `not m.spam and ${view === "trash" ? "" : "not "}m.trashed`;
      if (label) having.push(`bool_or(${bind(label)}::text = any(m.labels))`);
      if (query) {
        const q = `${bind(query)}::text`;
        having.push(`bool_or(${["m.subject", "m.from_email", "coalesce(m.from_name, '')", "m.body"].map((column) => holds(column, q)).join(" or ")} or exists (select 1 from unnest(${EVERY_RECIPIENT}) r where ${holds("r", q)}))`);
      }
      if (filter && !isEmptyFilter(filter)) having.push(`bool_or(${meets(filter, bind)})`);
      for (const entry of exclude ?? []) if (!isEmptyFilter(entry)) having.push(`not bool_or(${meets(entry, bind)})`);
      const latest = "date_trunc('milliseconds', max(m.created_at))";
      if (after) {
        const time = `${bind(new Date(after.time))}::timestamptz`;
        having.push(`(${latest} < ${time} or (${latest} = ${time} and m.thread_id collate "C" > ${bind(after.threadId)}::text collate "C"))`);
      }
      const page = await db.query<{ thread_id: string }>(
        `select m.thread_id from sandbox_messages m where m.mail_account_id = $1 and ${here}
         group by m.thread_id having ${having.join(" and ")}
         order by ${latest} desc, m.thread_id collate "C" limit ${bind(Math.max(0, Math.floor(limit)))}`,
        params,
      );
      if (page.length === 0) return [];
      const rows = await db.query(`select m.* from sandbox_messages m where m.mail_account_id = $1 and m.thread_id = any($2) and ${here}`, [accountId, page.map((row) => row.thread_id)]);
      const groups = new Map<string, SandboxMessage[]>(page.map((row) => [row.thread_id, []]));
      for (const row of rows) groups.get(row.thread_id)?.push(listed(row));
      // A conversation that went away between the two reads is left out.
      return [...groups.values()].filter((messages) => messages.length > 0);
    },
    async labels() {
      return (await db.query<{ label: string }>("select distinct unnest(labels) as label from sandbox_messages where mail_account_id = $1", [accountId])).map((row) => row.label);
    },
    async html(messageId) {
      return (await db.query<{ html: string }>("select html from sandbox_html where message_id = $1 and mail_account_id = $2", [messageId, accountId]))[0]?.html ?? null;
    },
  };
}

/** Give an email in the sandbox an HTML version, as a delivery would. */
export async function setSandboxHtml(db: Queryable, accountId: string, messageId: string, html: string): Promise<void> {
  await db.query(
    `insert into sandbox_html (message_id, mail_account_id, html) select id, mail_account_id, $3 from sandbox_messages where id = $1 and mail_account_id = $2
     on conflict (message_id) do update set html = excluded.html`,
    [messageId, accountId, html],
  );
}
