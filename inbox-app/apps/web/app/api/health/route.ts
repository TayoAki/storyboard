import { getDb } from "@app/db";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Work that should have started this long ago means that no worker is doing it. */
const LATE_SECONDS = 600;

/**
 * Is the service up? Answers 503 when the database cannot be reached. With
 * `?strict=1` also when work has been waiting too long, which is what a
 * monitoring service should ask; the platform asks without it, or a stopped
 * worker would keep a new web app from starting.
 */
export async function GET(request: Request) {
  const strict = new URL(request.url).searchParams.get("strict") === "1";
  try {
    const [row] = await getDb().query(
      `select count(*) filter (where status = 'queued')::int as queued,
              count(*) filter (where status = 'running')::int as running,
              count(*) filter (where status = 'dead')::int as dead,
              coalesce(extract(epoch from now() - min(created_at) filter (where status = 'queued')), 0)::int as oldest_queued_seconds,
              coalesce(extract(epoch from now() - min(run_at) filter (where status = 'queued' and run_at <= now())), 0)::int as late_seconds
       from jobs`,
    );
    if (strict && row.late_seconds > LATE_SECONDS) return NextResponse.json({ ok: false, error: "Work is waiting and nothing is doing it. Is the worker running?", queue: row }, { status: 503 });
    return NextResponse.json({ ok: true, queue: row });
  } catch (error) {
    // Anybody can open this address, and a database error names hosts, users and tables.
    console.error("[health]", error);
    return NextResponse.json({ ok: false, error: "The database could not be reached." }, { status: 503 });
  }
}
