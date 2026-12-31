import { getDb } from "@app/db";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [row] = await getDb().query(
      `select count(*) filter (where status = 'queued')::int as queued,
              count(*) filter (where status = 'running')::int as running,
              count(*) filter (where status = 'dead')::int as dead,
              coalesce(extract(epoch from now() - min(created_at) filter (where status = 'queued')), 0)::int as oldest_queued_seconds
       from jobs`,
    );
    return NextResponse.json({ ok: true, queue: row });
  } catch (error) {
    // Anybody can open this address, and a database error names hosts, users and tables.
    console.error("[health]", error);
    return NextResponse.json({ ok: false, error: "The database could not be reached." }, { status: 503 });
  }
}
