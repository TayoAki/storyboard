import { getDb, getIncident } from "@app/db";
import { notFound } from "next/navigation";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { NoteForm } from "@/components/admin/Forms";
import { requireOperator } from "@/components/admin/server";
import { howLong, INCIDENT_STATUS, LINES, words } from "@/components/admin/text";
import { Badge, Card, DateTime, DescriptionList, Section, Stack, Timeline, TimelineItem } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Incident · Admin" };

export default async function AdminIncidentPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOperator();
  const row = await getIncident(getDb(), (await params).id);
  if (!row) notFound();
  return (
    <>
      <AdminHeader title={row.title} />
      <Stack gap={6}>
        <Card>
          <DescriptionList items={[
            { term: "State", detail: <Badge tone={INCIDENT_STATUS[row.status]!.tone}>{INCIDENT_STATUS[row.status]!.label}</Badge> }, { term: "How bad", detail: words(row.severity) },
            { term: "Started", detail: <DateTime value={row.started_at} /> }, { term: "Resolved", detail: row.resolved_at ? <DateTime value={row.resolved_at} /> : "Not yet" },
            { term: "Lasted", detail: howLong(((row.resolved_at ?? new Date()).getTime() - row.started_at.getTime()) / 1000) }, { term: "Opened by", detail: row.created_by },
          ]} />
        </Card>
        <NoteForm key={row.status} incidentId={row.id} status={row.status} />
        <Section title="Notes">
          <Timeline>{row.entries.map((note) => <TimelineItem key={note.id} tone={INCIDENT_STATUS[note.status]!.tone} title={INCIDENT_STATUS[note.status]!.label} time={<DateTime value={note.at} />}><p style={LINES}>{note.body}</p><p className="ui-muted">{note.by_email}</p></TimelineItem>)}</Timeline>
        </Section>
      </Stack>
    </>
  );
}
