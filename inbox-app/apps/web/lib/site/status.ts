import type { Queryable } from "@app/db";

/** Mail that should have been picked up by now is late after this long. */
export const LATE_SECONDS = 120;
export type ServiceState = { database: boolean; mail: "idle" | "working" | "late" | "unknown"; oldestSeconds: number };

/**
 * The state of this installation for the public status page. It counts work
 * that is due and reveals nothing about anyone: no numbers of mailboxes, no
 * volumes. Work planned for later is not late, so only jobs whose time has
 * come are looked at.
 */
export async function serviceState(db: Queryable): Promise<ServiceState> {
  try {
    const [row] = await db.query<{ running: boolean; oldest: number | null }>(
      `select coalesce(bool_or(status = 'running'), false) as running,
              extract(epoch from now() - min(run_at) filter (where status = 'queued' and run_at <= now()))::int as oldest
       from jobs where status in ('queued', 'running')`,
    );
    const oldest = row?.oldest ?? 0;
    return { database: true, mail: oldest > LATE_SECONDS ? "late" : row?.running || oldest > 0 ? "working" : "idle", oldestSeconds: oldest };
  } catch {
    return { database: false, mail: "unknown", oldestSeconds: 0 };
  }
}
