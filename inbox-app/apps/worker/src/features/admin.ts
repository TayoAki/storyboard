import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { settingsPresent } from "@app/core";
import { createDb, type Db } from "@app/db";

/**
 * This worker saying it is alive, so the operator can tell "nothing to do"
 * from "nobody is working". It runs beside the job loop on a connection of its
 * own: a worker busy with one long job still reports.
 *
 * It reports which settings it has (true or false, never a value) and which
 * migrations its copy of the code came with. Nothing about any mailbox.
 */
export const REPORT_EVERY_MS = 15_000;

const migrationFiles = () => {
  try {
    return readdirSync(new URL("../../../../packages/db/migrations", import.meta.url)).filter((name) => name.endsWith(".sql")).sort();
  } catch {
    return [];
  }
};

export async function reportWorker(db: Db, id: string, env: Record<string, string | undefined> = process.env): Promise<void> {
  await db.query(
    `insert into admin_workers (id, node_version, settings, migrations) values ($1, $2, $3, $4)
     on conflict (id) do update set seen_at = now(), stopped_at = null`,
    [id, process.version, JSON.stringify(settingsPresent(env)), migrationFiles()],
  );
}
export const workerStopped = (db: Db, id: string) => db.query("update admin_workers set stopped_at = now(), seen_at = now() where id = $1", [id]);

function start(): void {
  const db = createDb();
  const id = `worker_${randomUUID().slice(0, 8)}`;
  const complain = (error: unknown) => console.error("[worker] could not report its state", error instanceof Error ? error.message : error);
  const report = () => reportWorker(db, id).catch(complain);
  void report().then(() => db.query("delete from admin_workers where seen_at < now() - interval '14 days'").catch(complain));
  const timer = setInterval(() => void report(), REPORT_EVERY_MS);
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      clearInterval(timer);
      void workerStopped(db, id).catch(complain).finally(() => db.close());
    });
  }
}

// Only in the worker process itself, not in the tests that import the handlers.
if (process.argv[1] && fileURLToPath(new URL("../index.ts", import.meta.url)) === process.argv[1]) start();
