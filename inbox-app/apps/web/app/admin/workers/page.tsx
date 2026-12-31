import { getDb, listWorkers, WORKER_SILENT_SECONDS } from "@app/db";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { Ago, At } from "@/components/admin/Bits";
import { requireOperator } from "@/components/admin/server";
import { AutoRefresh } from "@/components/Buttons";
import { Alert, Badge, EmptyState, SimpleTable, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Workers · Admin" };
const STATE = { running: { label: "Running", tone: "good" }, stopped: { label: "Stopped", tone: "neutral" }, lost: { label: "Went silent", tone: "bad" } } as const;

export default async function AdminWorkersPage() {
  await requireOperator();
  const workers = await listWorkers(getDb());
  const running = workers.filter((worker) => worker.state === "running").length;
  return (
    <>
      <AdminHeader title="Workers" description={`The programs that read and change mail. Each reports every 15 seconds; after ${WORKER_SILENT_SECONDS} seconds without a word it counts as gone.`} />
      <AutoRefresh seconds={15} />
      {workers.length === 0 ? <EmptyState icon="alert" title="No worker has ever reported" description="Start one with pnpm worker. Until then email waits; nothing is lost." /> : (
        <Stack gap={5}>
          {running === 0 && <Alert tone="bad" title="No worker is running">Email waits, and nothing is lost, until one starts.</Alert>}
          <SimpleTable
            caption="Workers" columns={[{ header: "Worker" }, { header: "State" }, { header: "Last heard" }, { header: "Started" }, { header: "Node" }]}
            rows={workers.map((worker) => ({ key: worker.id, cells: [worker.id, <Badge key="s" tone={STATE[worker.state].tone}>{STATE[worker.state].label}</Badge>, <Ago key="h" value={worker.seen_at} />, <At key="b" value={worker.started_at} />, worker.node_version ?? ""] }))}
          />
          <p className="ui-muted">Workers not heard from for 14 days are left out.</p>
        </Stack>
      )}
    </>
  );
}
