import { getDb, healthChecks, listAdminLog, listIncidents, serviceNumbers } from "@app/db";
import Link from "next/link";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { Ago, LogTable, Text } from "@/components/admin/Bits";
import { SampleButton } from "@/components/admin/SampleButton";
import { requireOperator } from "@/components/admin/server";
import { count, INCIDENT_STATUS, plural } from "@/components/admin/text";
import { AutoRefresh } from "@/components/Buttons";
import { Badge, Card, Grid, LinkButton, Section, SimpleTable, Stack, StatCard } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Overview · Admin" };
const STATE = { good: { label: "Good", tone: "good" }, warn: { label: "Look at it", tone: "warn" }, bad: { label: "Broken", tone: "bad" } } as const;

export default async function AdminOverviewPage() {
  await requireOperator();
  const db = getDb();
  const [now, incidents, log] = await Promise.all([serviceNumbers(db), listIncidents(db, true), listAdminLog(db, { limit: 8 })]);
  return (
    <>
      <AdminHeader title="Overview" description="How the service is doing right now." actions={process.env.NODE_ENV === "production" ? undefined : <SampleButton />} />
      <AutoRefresh seconds={15} />
      <Stack gap={6}>
        <Card flush>
          <SimpleTable
            caption="Health" columns={[{ header: "Part" }, { header: "State" }, { header: "What it says" }]}
            rows={healthChecks(now).map((check) => ({ key: check.name, cells: [<Link key="name" href={check.href}>{check.name}</Link>, <Badge key="state" tone={STATE[check.state].tone}>{STATE[check.state].label}</Badge>, check.says] }))}
          />
        </Card>
        <Grid min={170}>
          <StatCard label="Finished in the last hour" value={count(now.done_hour)} hint="jobs" />
          <StatCard label="Running now" value={count(now.running)} hint="jobs" />
          <StatCard label="Planned for later" value={count(now.planned)} hint="jobs" />
          <StatCard label="People" value={count(now.people)} hint={plural(now.mailboxes, "mailbox", "mailboxes")} />
          <StatCard label="Announcements showing" value={count(now.announcements)} />
        </Grid>
        {incidents.length > 0 && (
          <Section title="Open incidents">
            <SimpleTable
              caption="Open incidents" columns={[{ header: "What" }, { header: "State" }, { header: "Since" }]}
              rows={incidents.map((incident) => ({ key: incident.id, cells: [<Text key="t"><Link href={`/admin/incidents/${incident.id}`}>{incident.title}</Link></Text>, <Badge key="s" tone={INCIDENT_STATUS[incident.status]!.tone}>{INCIDENT_STATUS[incident.status]!.label}</Badge>, <Ago key="w" value={incident.started_at} />] }))}
            />
          </Section>
        )}
        <Section title="Latest in the log" actions={<LinkButton href="/admin/log" size="sm">Whole log</LinkButton>}><LogTable caption="Latest in the log" entries={log} empty="Nothing yet." /></Section>
      </Stack>
    </>
  );
}
