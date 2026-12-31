import { getDb, listIncidents } from "@app/db";
import Link from "next/link";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { At, Text } from "@/components/admin/Bits";
import { requireOperator } from "@/components/admin/server";
import { count, howLong, INCIDENT_STATUS, words } from "@/components/admin/text";
import { Badge, EmptyState, LinkButton, SimpleTable } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Incidents · Admin" };

export default async function AdminIncidentsPage() {
  await requireOperator();
  const rows = await listIncidents(getDb());
  return (
    <>
      <AdminHeader title="Incidents" description="Your own notes on what went wrong and what was done. Customers never see them." actions={<LinkButton variant="primary" href="/admin/incidents/new">Open an incident</LinkButton>} />
      {rows.length === 0 ? <EmptyState icon="shield" title="No incidents yet" description="Open one when something breaks, so the next person knows what was tried." /> : (
        <SimpleTable
          caption="Incidents" columns={[{ header: "What" }, { header: "State" }, { header: "How bad" }, { header: "Started" }, { header: "Lasted", align: "right" }, { header: "Notes", align: "right" }]}
          rows={rows.map((row) => ({ key: row.id, cells: [<Text key="t"><Link href={`/admin/incidents/${row.id}`}>{row.title}</Link></Text>, <Badge key="s" tone={INCIDENT_STATUS[row.status]!.tone}>{INCIDENT_STATUS[row.status]!.label}</Badge>, words(row.severity), <At key="a" value={row.started_at} />, howLong(((row.resolved_at ?? new Date()).getTime() - row.started_at.getTime()) / 1000), count(row.notes)] }))}
        />
      )}
    </>
  );
}
