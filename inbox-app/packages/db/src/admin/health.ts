import type { Queryable } from "../db";
import { adminQuery } from "./columns";

/** Not heard from for this long: the worker is gone. It reports every 15 seconds. */
export const WORKER_SILENT_SECONDS = 45;

export type WorkerRow = {
  id: string; started_at: Date; seen_at: Date; stopped_at: Date | null; node_version: string | null; settings: Record<string, boolean>; migrations: string[];
  /** running; stopped: it said goodbye; lost: it went silent. */
  state: "running" | "stopped" | "lost";
};
export const listWorkers = (db: Queryable) => adminQuery<WorkerRow>(
  db,
  `select w.id, w.started_at, w.seen_at, w.stopped_at, w.node_version, w.settings, w.migrations,
     case when w.stopped_at is not null then 'stopped' when w.seen_at > now() - make_interval(secs => $1) then 'running' else 'lost' end as state
   from admin_workers w order by (w.stopped_at is null) desc, w.seen_at desc limit 50`,
  [WORKER_SILENT_SECONDS],
);

export type ServiceNumbers = {
  due: number; oldest_seconds: number; running: number; held: number; dead: number; dead_day: number; done_hour: number; planned: number;
  workers: number; workers_lost: number; paused: number; people: number; mailboxes: number; announcements: number;
};
export async function serviceNumbers(db: Queryable): Promise<ServiceNumbers> {
  const [[jobs], [rest]] = await Promise.all([
    adminQuery(
      db,
      `select count(*) filter (where j.status = 'queued' and j.run_at <= now())::int as due,
         coalesce(extract(epoch from now() - min(j.run_at) filter (where j.status = 'queued' and j.run_at <= now())), 0)::int as oldest_seconds,
         count(*) filter (where j.status = 'running')::int as running, count(*) filter (where j.status = 'queued' and j.held_run_at is not null)::int as held,
         count(*) filter (where j.status = 'queued' and j.held_run_at is null and j.run_at > now())::int as planned,
         count(*) filter (where j.status = 'dead')::int as dead, count(*) filter (where j.status = 'dead' and j.finished_at > now() - interval '24 hours')::int as dead_day,
         count(*) filter (where j.status = 'done' and j.finished_at > now() - interval '1 hour')::int as done_hour
       from jobs j where j.status <> 'done' or j.finished_at > now() - interval '1 hour'`,
    ),
    adminQuery(
      db,
      `select (select count(*) from admin_workers w where w.stopped_at is null and w.seen_at > now() - make_interval(secs => $1))::int as workers,
         (select count(*) from admin_workers w where w.stopped_at is null and w.seen_at <= now() - make_interval(secs => $1) and w.seen_at > now() - interval '1 day')::int as workers_lost,
         (select count(*) from admin_mailbox_pauses)::int as paused, (select count(*) from users)::int as people, (select count(*) from mail_accounts)::int as mailboxes,
         (select count(*) from admin_announcements a where a.starts_at <= now() and (a.ends_at is null or a.ends_at > now()))::int as announcements`,
      [WORKER_SILENT_SECONDS],
    ),
  ]);
  return { ...jobs, ...rest } as ServiceNumbers;
}

export type HealthCheck = { name: string; state: "good" | "warn" | "bad"; says: string; href: string };
const n = (value: number, one: string, many = `${one}s`) => `${value.toLocaleString("en-US")} ${value === 1 ? one : many}`;
/** What an operator should look at first. Pure, so each sentence is tested. */
export function healthChecks(now: ServiceNumbers): HealthCheck[] {
  const minutes = Math.round(now.oldest_seconds / 60);
  const late = now.oldest_seconds > 120;
  return [
    now.workers > 0
      ? { name: "Worker", state: "good", says: `${n(now.workers, "worker")} running.`, href: "/admin/workers" }
      : { name: "Worker", state: "bad", says: "No worker is running. Email waits, and nothing is lost, until one starts.", href: "/admin/workers" },
    late
      ? { name: "Queue", state: now.oldest_seconds > 900 ? "bad" : "warn", says: `${n(now.due, "job")} due. The oldest has waited ${n(minutes, "minute")}.`, href: "/admin/queue" }
      : { name: "Queue", state: "good", says: now.due > 0 ? `${n(now.due, "job")} due, none waiting long.` : "Nothing is waiting.", href: "/admin/queue" },
    now.dead_day > 0
      ? { name: "Failed jobs", state: "warn", says: `${n(now.dead_day, "job")} gave up in the last 24 hours. ${now.dead.toLocaleString("en-US")} in all.`, href: "/admin/dead" }
      : { name: "Failed jobs", state: "good", says: now.dead > 0 ? `None in the last 24 hours. ${n(now.dead, "older one")} still listed.` : "None.", href: "/admin/dead" },
    now.paused > 0
      ? { name: "Paused mailboxes", state: "warn", says: `${n(now.paused, "mailbox", "mailboxes")} paused, holding ${n(now.held, "job")}.`, href: "/admin/mailboxes?state=paused" }
      : { name: "Paused mailboxes", state: "good", says: "None.", href: "/admin/mailboxes" },
  ];
}
