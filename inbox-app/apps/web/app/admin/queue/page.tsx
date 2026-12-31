import { getDb, queueByType, slowJobs, speedByType, SLOW_SECONDS } from "@app/db";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { JobTable, None, TypeLink } from "@/components/admin/Bits";
import { requireOperator } from "@/components/admin/server";
import { count, howLong } from "@/components/admin/text";
import { AutoRefresh } from "@/components/Buttons";
import { EmptyState, Grid, Section, SimpleTable, Stack, StatCard } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Queue · Admin" };
const right = "right" as const;

export default async function AdminQueuePage() {
  await requireOperator();
  const db = getDb();
  const [queue, speed, slow] = await Promise.all([queueByType(db), speedByType(db), slowJobs(db)]);
  const sum = (key: "due" | "running" | "planned" | "held") => count(queue.reduce((total, row) => total + row[key], 0));
  const oldest = Math.max(0, ...queue.map((row) => row.oldest_seconds ?? 0));
  return (
    <>
      <AdminHeader title="Queue" description="Work waiting for the worker, by kind, and how long it takes." />
      <AutoRefresh seconds={15} />
      <Stack gap={6}>
        <Grid min={150}>
          <StatCard label="Due now" value={sum("due")} hint={oldest > 0 ? `oldest waits ${howLong(oldest)}` : "none waiting"} />
          <StatCard label="Running" value={sum("running")} />
          <StatCard label="Planned for later" value={sum("planned")} />
          <StatCard label="Held" value={sum("held")} hint="paused mailboxes" />
        </Grid>
        <Section title="By kind">
          {queue.length === 0 ? <EmptyState compact icon="check-circle" title="Nothing in the queue" description="And nothing finished in the last 24 hours." /> : (
            <SimpleTable
              caption="Jobs by kind" columns={[{ header: "Kind" }, { header: "Due", align: right }, { header: "Oldest waits", align: right }, { header: "Running", align: right }, { header: "Later", align: right }, { header: "Held", align: right }, { header: "Gave up", align: right }, { header: "Done, 24 h", align: right }]}
              rows={queue.map((row) => ({ key: row.type, cells: [<TypeLink key="t" type={row.type} />, count(row.due), row.oldest_seconds === null ? "" : howLong(row.oldest_seconds), count(row.running), count(row.planned), count(row.held), count(row.dead), count(row.done_day)] }))}
            />
          )}
        </Section>
        <Section title="How long they take" description="The last attempt of each job finished in the last 24 hours.">
          <SimpleTable
            caption="Time per kind" empty={<None>Nothing finished in the last 24 hours.</None>} columns={[{ header: "Kind" }, { header: "Jobs", align: right }, { header: "Half are under", align: right }, { header: "95 in 100 are under", align: right }, { header: "Longest", align: right }]}
            rows={speed.map((row) => ({ key: row.type, cells: [<TypeLink key="t" type={row.type} />, count(row.runs), howLong(row.half_seconds), howLong(row.most_seconds), howLong(row.longest_seconds)] }))}
          />
        </Section>
        <Section title="Slow jobs" description={`Longer than ${SLOW_SECONDS} seconds: those running now, then the slowest of the last 24 hours.`}><JobTable caption="Slow jobs" jobs={[...slow.running, ...slow.finished]} empty="None." /></Section>
      </Stack>
    </>
  );
}
