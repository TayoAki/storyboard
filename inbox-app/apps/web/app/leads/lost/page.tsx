import { ensureLeadStages, getDb, leadReport, listLeads, listLostReasons } from "@app/db";
import Link from "next/link";
import { LeadsNav } from "@/components/leads/LeadsNav";
import { LostReasons } from "@/components/leads/LostReasons";
import { day, money } from "@/components/people/format";
import { timezoneOf } from "@/components/people/page-data";
import { BarChart, Card, EmptyState, Grid, PageHeader, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** Why leads were lost, the latest ones, and the reasons to choose from. */
export default async function LostLeadsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  await ensureLeadStages(db, account.id);
  const [reasons, report, { leads, total }, tz] = await Promise.all([listLostReasons(db, account.id), leadReport(db, account.id, null), listLeads(db, account.id, { state: "lost" }, { pageSize: 15 }), timezoneOf(account)]);
  return (
    <>
      <PageHeader title="Lost leads" description="What got away, and why." />
      <LeadsNav />
      <Stack gap={5}>
        <Grid min={320}>
          <Card fill title="Why" description="All leads so far.">
            {report.reasons.length === 0 ? <EmptyState compact icon="check-circle" title="Nothing lost yet" /> : <BarChart height={230} label="Lost leads by reason" data={report.reasons.slice(0, 8).map((entry) => ({ label: entry.name, value: entry.leads }))} />}
          </Card>
          <LostReasons reasons={reasons} />
        </Grid>
        {total > 0 && (
          <Card flush title="Latest" footer={total > leads.length ? <Link href="/leads/list?state=lost">All {total}</Link> : undefined}>
            <SimpleTable caption="Lost leads" columns={[{ header: "Lead" }, { header: "Why" }, { header: "Value", align: "right" }, { header: "Lost" }]}
              rows={leads.map((lead) => ({ key: lead.id, cells: [<span key="t" style={{ display: "inline-block", minWidth: 120, overflowWrap: "anywhere" }}><Link href={`/leads/${lead.id}`}>{lead.title}</Link></span>, <span key="w">{lead.lostReason ?? <span className="ui-muted">No reason given</span>}{lead.lostNote && <div className="ui-muted">{lead.lostNote}</div>}</span>, money(lead.valueCents, lead.currency), <span key="d" style={{ whiteSpace: "nowrap" }}>{day(lead.closedAt, tz)}</span>] }))} />
          </Card>
        )}
      </Stack>
    </>
  );
}
