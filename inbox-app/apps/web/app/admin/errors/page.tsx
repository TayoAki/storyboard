import { ERROR_WORDS, errorLabel, getDb, serviceErrors } from "@app/db";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { Bars } from "@/components/admin/Charts";
import { PeriodLinks } from "@/components/admin/PeriodLinks";
import { daysOf, requireOperator, type Search } from "@/components/admin/server";
import { Ago, Text } from "@/components/admin/Bits";
import { count, plural, shortDay, words } from "@/components/admin/text";
import { Card, EmptyState, Section, SimpleTable, Stack, Alert } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Errors · Admin" };
const SOURCE = { job: "Jobs that gave up", mail: "Changing mail", connect: "Connecting a mailbox", notify: "Slack and Telegram", ai: "AI" };

export default async function AdminErrorsPage({ searchParams }: { searchParams: Search }) {
  await requireOperator();
  const days = daysOf((await searchParams).days);
  const data = await serviceErrors(getDb(), days);
  return (
    <>
      <AdminHeader title="Errors" description="Problems with mail providers, AI and our own work. A call that worked on a later try is not counted." actions={<PeriodLinks path="/admin/errors" days={days} />} />
      <Stack gap={6}>
        {data.watching > 0 && <Alert tone="warn" title={`${plural(data.watching, "mailbox", "mailboxes")} cannot be watched for changes right now`}>The app keeps trying. Often the mailbox has to be connected again.</Alert>}
        {data.rows.length === 0 ? <EmptyState icon="check-circle" title={`No errors in the last ${days} days`} /> : (
          <>
            <Card><Bars title="Errors per day" label="Errors per day, in UTC" data={data.perDay.map((row) => ({ label: shortDay(row.day), value: row.times }))} /></Card>
            <Section title="What goes wrong">
              <SimpleTable
                caption="Errors by place and kind" columns={[{ header: "Where" }, { header: "Service" }, { header: "Error" }, { header: "Times", align: "right" }, { header: "Mailboxes", align: "right" }, { header: "Last" }]}
                rows={data.rows.map((row) => ({ key: `${row.source}:${row.provider}:${row.error_class}`, cells: [SOURCE[row.source], row.provider ? words(row.provider) : "", <Text key="e">{errorLabel(row.error_class)} <span className="ui-muted">{ERROR_WORDS[row.error_class]?.means}</span></Text>, count(row.times), count(row.mailboxes), <Ago key="l" value={row.last_at} />] }))}
              />
            </Section>
          </>
        )}
      </Stack>
    </>
  );
}
