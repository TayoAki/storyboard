import { errorLabel, getDb, jobType } from "@app/db";
import { notFound } from "next/navigation";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { Lines } from "@/components/admin/Charts";
import { JobTable, None } from "@/components/admin/Bits";
import { requireOperator } from "@/components/admin/server";
import { count, query } from "@/components/admin/text";
import { Card, LinkButton, Section, SimpleTable, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Kind of job · Admin" };

export default async function AdminJobTypePage({ params }: { params: Promise<{ type: string }> }) {
  await requireOperator();
  const type = decodeURIComponent((await params).type);
  const data = await jobType(getDb(), type);
  if (!data) notFound();
  return (
    <>
      <AdminHeader title={type} description="One kind of job. Hours are in UTC." actions={<LinkButton href={`/admin/dead${query({ type })}`}>Its failed jobs</LinkButton>} />
      <Stack gap={6}>
        <Card><Lines title="Finished in the last 24 hours" label="Jobs per hour" labels={data.hours.map((row) => row.hour)} series={[{ name: "Done", values: data.hours.map((row) => row.done) }, { name: "Gave up", values: data.hours.map((row) => row.dead) }]} /></Card>
        <Section title="Why it fails" description="Jobs that gave up, and jobs that failed at least once and are tried again.">
          <SimpleTable caption="Errors" empty={<None>No errors.</None>} columns={[{ header: "Error" }, { header: "Gave up", align: "right" }, { header: "Trying again", align: "right" }]} rows={data.errors.map((row) => ({ key: row.error_class, cells: [errorLabel(row.error_class), count(row.dead), count(row.trying)] }))} />
        </Section>
        <Section title="Latest jobs"><JobTable caption="Latest jobs" jobs={data.recent} empty="None." /></Section>
      </Stack>
    </>
  );
}
