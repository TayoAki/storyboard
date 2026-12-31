/**
 * How long the report queries take on a large mailbox. Not a test: run it by hand
 * against an empty database of your own (it fills it with made-up facts):
 *
 *   DATABASE_URL=postgres://inbox:inbox@localhost:5432/inbox_perf npx tsx packages/db/test/reports-timing.ts 200000
 */
import * as r from "../src";
import { REPORT_SECTIONS } from "@app/core";

const db = r.createDb();
const total = Number(process.argv[2] ?? 200_000);
await r.migrate(db);
const A = "acct_timing";
const now = new Date();
if ((await db.query("select 1 from mail_facts where mail_account_id = $1 limit 1", [A])).length === 0) {
  await db.query("insert into users (id, email) values ('u_t', 't@t.test') on conflict do nothing");
  await db.query("insert into mail_accounts (id, user_id, provider, email) values ($1, 'u_t', 'sandbox', 'me@t.test') on conflict do nothing", [A]);
  await db.query("insert into account_settings (mail_account_id, timezone) values ($1, 'Europe/Berlin') on conflict do nothing", [A]);
  await db.query("insert into report_state (mail_account_id, caught_up_at, complete_all) values ($1, now(), true)", [A]);
  // Three years; two in five from people, in conversations of about five; 3,000 correspondents at 600 companies.
  await db.query(
    `insert into mail_facts (mail_account_id, message_id, thread_id, at, outbound, kind, person, person_name, domain, recipients, text_chars, files, file_bytes, file_kinds, file_sizes)
     select $1, 'm' || i, case when p then 'p' || (i / 12) else 'x' || i end, now() - (i::float8 / $2) * interval '3 years' - random() * interval '6 hours', p and o,
       case when p then 'person' when i % 3 = 0 then 'automatic' else 'list' end, case when p and o then '' when p then c else 'news' || (i % 400) || '@list' || (i % 400) || '.test' end, 'Name', case when p and o then '' when p then split_part(c, '@', 2) else 'list' || (i % 400) || '.test' end,
       case when p and o then array[c] else '{}' end, 500, case when i % 9 = 0 then 1 else 0 end, case when i % 9 = 0 then 20000 else 0 end, case when i % 9 = 0 then '{pdf}'::text[] else '{}' end, case when i % 9 = 0 then '{20000}'::bigint[] else '{}' end
     from (select i, i % 12 < 5 as p, i % 12 in (1, 3) as o, 'p' || ((i / 12) % 3000) || '@c' || ((i / 12) % 600) || '.test' as c from generate_series(0, $2::int - 1) i) s`,
    [A, total],
  );
  const threads = (await db.query("select distinct thread_id from mail_facts where kind = 'person'")).map((row) => row.thread_id);
  const began = Date.now();
  for (let i = 0; i < threads.length; i += 100) await db.tx((tx) => r.rebuildWaits(tx, A, threads.slice(i, i + 100)));
  console.log(`waits of ${threads.length} conversations: ${Date.now() - began} ms`);
  await db.query("insert into mail_inbox_days (mail_account_id, day, conversations, unread) select $1, d::date, 100, 5 from generate_series(now() - interval '1 year', now(), '1 day') d on conflict do nothing", [A]);
  await db.query("vacuum analyze mail_facts"); await db.query("vacuum analyze mail_waits");
}
const state = (await r.getReportState(db, A))!;
await r.saveReportHours(db, A, { useWorkingHours: true, days: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" });
const working = (await r.getReportState(db, A))!;
await r.saveReportHours(db, A, r.DEFAULT_REPORT_HOURS);
const year = r.periodRange(A, state, "last_365", now);
const contact = (await r.peopleReport(db, year, state, 1)).rows[0]!.email;
const goal = { id: "g", createdAt: now, kind: "reply_within" as const, name: "g", targetMinutes: 60, targetPercent: 90, workingHours: true, scope: "everyone" as const, scopeValue: null };
const work: Record<string, () => Promise<unknown>> = {
  "state and coverage": () => r.getReportState(db, A),
  "count of the period": () => r.countRange(db, year),
  "volume per day": () => r.volumePerDay(db, year),
  "busiest times": () => r.busyTimes(db, year),
  "your response times": async () => r.replyReport(await r.answersIn(db, year, "you", state), year, false),
  "the same in working hours": async () => r.replyReport(await r.answersIn(db, year, "you", working), year, true),
  "longest waiting": () => r.waitingReport(db, A, "you", now),
  people: () => r.peopleReport(db, year, state),
  companies: () => r.companiesReport(db, year, state),
  "one person": () => r.contactReport(db, year, state, "person", contact),
  "one company": () => r.contactReport(db, year, state, "domain", contact.split("@")[1]!),
  conversations: () => r.conversationReport(db, year),
  categories: () => r.categoryReport(db, year, state),
  subscriptions: () => r.subscriptionReport(db, year, new Date(0)),
  attachments: () => r.attachmentReport(db, year),
  "13 weeks compared": () => r.compareSpans(db, A, state, "week", 13, now),
  "13 months compared": () => r.compareSpans(db, A, state, "month", 13, now),
  "a goal over 12 weeks": () => r.goalProgress(db, A, working, goal, now),
  "a saved report with everything": () => r.buildReport(db, A, state, { name: "x", period: "last_365", sections: [...REPORT_SECTIONS] }, now),
};
const [size] = await db.query("select (select count(*) from mail_facts)::int as facts, (select count(*) from mail_waits)::int as waits, pg_size_pretty(pg_total_relation_size('mail_facts') + pg_total_relation_size('mail_waits')) as size");
console.log(`${size.facts} messages, ${size.waits} waits, ${size.size}. Twelve months: ${(await r.countRange(db, year)).received} received. Median and slowest of 7 runs, ms:`);
for (const [name, run] of Object.entries(work)) {
  const took: number[] = [];
  for (let i = 0; i < 7; i++) { const began = performance.now(); await run(); took.push(performance.now() - began); }
  took.sort((a, b) => a - b);
  console.log(`${name.padEnd(34)} ${took[3]!.toFixed(0).padStart(5)} ${took[6]!.toFixed(0).padStart(5)}`);
}
await db.close();
