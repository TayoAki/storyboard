import { planHas } from "@app/core";
import { billingSetup, companyPlan, companyReport } from "@app/db";
import { CompanyHeader } from "@/components/company/CompanyHeader";
import { FeatureNote } from "@/components/company/FeatureNote";
import { Card, EmptyState, Grid, LinkButton, SimpleTable, Stack, StatCard } from "@/components/ui";
import { inCompany } from "@/lib/company";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reports · Company · Inbox app" };
const PERIODS = [7, 30, 90] as const;
const count = (n: number) => n.toLocaleString("en");

/** Figures only, mailbox by mailbox. No sender, subject or text of anybody's mail. */
export default async function CompanyReportsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const page = await inCompany();
  if (!page) return null;
  const { company, db } = page;
  const asked = (await searchParams).days;
  const days = PERIODS.find((entry) => String(entry) === asked) ?? 30;
  const head = <CompanyHeader eyebrow={company.name} title="Reports" description="How much mail the company gets, and how much of it the app takes care of. Figures only: nobody’s emails are shown." />;
  if (!page.runs) return <>{head}<EmptyState icon="lock" title="Only the owner and admins see these figures" /></>;
  if (!planHas((await companyPlan(db, company.id, billingSetup())).plan, "companyReports")) return <>{head}<FeatureNote feature="companyReports" /><EmptyState icon="chart" title="Nothing to show on this plan" action={<LinkButton href="/insights">Analytics of this mailbox</LinkButton>} /></>;
  const rows = await companyReport(db, company.id, days);
  const sum = (key: "emails" | "sorted" | "actions" | "answers") => rows.reduce((total, row) => total + row[key], 0);
  return (
    <>
      {head}
      <Stack gap={5}>
        <nav aria-label="Period" className="ui-row">{PERIODS.map((entry) => <LinkButton key={entry} size="sm" variant={entry === days ? "primary" : "secondary"} aria-current={entry === days ? "true" : undefined} href={`/company/reports?days=${entry}`}>{entry} days</LinkButton>)}</nav>
        <Grid min={210}>
          <StatCard label="Emails looked at" value={count(sum("emails"))} hint={`last ${days} days`} />
          <StatCard label="Sorted by a rule" value={count(sum("sorted"))} hint={sum("emails") ? `${Math.round((sum("sorted") / sum("emails")) * 100)}% of them` : "no mail yet"} />
          <StatCard label="Actions done" value={count(sum("actions"))} hint="labels, drafts, archiving and more" />
          <StatCard label="Answers by the assistant" value={count(sum("answers"))} hint="questions people asked it" />
        </Grid>
        {rows.length === 0 ? <EmptyState icon="inbox" title="No mailbox yet" /> : (
          <Card flush>
            <SimpleTable caption={`By mailbox, last ${days} days`} columns={[{ header: "Mailbox" }, { header: "Emails", align: "right" }, { header: "Sorted", align: "right" }, { header: "Actions", align: "right" }, { header: "Assistant", align: "right" }]}
              rows={rows.map((row) => ({ key: row.id, cells: [<span key="m" style={{ overflowWrap: "anywhere" }}>{row.email}</span>, count(row.emails), count(row.sorted), count(row.actions), count(row.answers)] }))} />
          </Card>
        )}
      </Stack>
    </>
  );
}
