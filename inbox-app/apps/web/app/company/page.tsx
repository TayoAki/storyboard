import { COMPANY_ROLE_WORDS } from "@app/core";
import { companyMailboxes, companyPeople, companyPlanStatus, testMode, billingSetup } from "@app/db";
import { UseBar } from "@/components/billing/Parts";
import { CompanyHeader } from "@/components/company/CompanyHeader";
import { CompanySwitch, NameForm } from "@/components/company/Forms";
import { Alert, Badge, Card, DateTime, EmptyState, Grid, LinkButton, PageHeader, Row, Stack, StatCard } from "@/components/ui";
import { companyPage } from "@/lib/company";

export const dynamic = "force-dynamic";
export const metadata = { title: "Company · Inbox app" };

/** What the company is at a glance: its plan, its people and its mailboxes. */
export default async function CompanyPage() {
  const page = await companyPage();
  if (!page) return null;
  if (!page.company) {
    return (
      <>
        <PageHeader title="Company" description="Your company owns the mailboxes and has the plan. You are in none yet." />
        <Grid min={300}>
          <Card title="Add your first mailbox" description="A company is made for you along with it. You can name it afterwards." footer={<LinkButton href="/accounts" variant="primary">Add a mailbox</LinkButton>} />
          <Card title="Or start with the company" description="Name it, invite people and choose a plan first."><NameForm /></Card>
        </Grid>
        <EmptyState icon="mail" title="Were you invited?" description="Open the link you were sent, and you join that company instead." />
      </>
    );
  }
  const { company, db, all } = page;
  const [status, people, mailboxes] = await Promise.all([companyPlanStatus(db, company.id), companyPeople(db, company.id), companyMailboxes(db, company.id)]);
  const { plan, subscription, standing } = status;
  const sells = billingSetup().on;
  const limited = status.uses.filter((use) => use.limit !== null);
  const without = people.filter((person) => person.mailboxes.length === 0).length;
  return (
    <>
      <CompanyHeader title={company.name} description={<>You are {company.role === "owner" ? "the owner" : company.role === "admin" ? "an admin" : "a member"}. {COMPANY_ROLE_WORDS[company.role].about}</>}
        actions={page.runs && <LinkButton href="/company/people/invite" variant="primary" icon="plus">Invite someone</LinkButton>} />
      <Stack gap={5}>
        {all.length > 1 && <Card><CompanySwitch current={company.id} companies={all.map(({ id, name }) => ({ id, name }))} /></Card>}
        {standing === "grace" || (standing === "ended" && subscription) ? <Alert tone="warn" title="A payment did not go through" actions={<LinkButton size="sm" href="/billing">See the plan</LinkButton>}>The company’s paid plan is at risk.</Alert> : null}
        <Grid min={210}>
          <StatCard label="People" value={people.length} hint={without ? `${without} without a mailbox yet` : "all with a mailbox"} />
          <StatCard label="Mailboxes" value={mailboxes.length} hint={plan.mailboxesPerPerson ? `${plan.mailboxesPerPerson} for each person included` : "in this company"} />
          <StatCard label="Plan" value={plan.name} hint={plan.price ? `${plan.price}${plan.period ? ` ${plan.period}` : ""}` : sells ? "Nothing to pay" : "No plans are sold here"} />
        </Grid>
        <Grid min={300}>
          <Card title="Plan" actions={sells && <Badge tone={subscription?.status === "trialing" ? "info" : standing === "paid" ? "good" : "neutral"}>{subscription?.status === "trialing" ? "Free trial" : standing === "paid" ? "Active" : "Not paid for"}</Badge>} footer={<LinkButton size="sm" href="/billing">Plan and billing</LinkButton>}>
            <Stack gap={4}>
              {subscription?.status === "trialing" && subscription.periodEnd && <p style={{ margin: 0 }}>Free until <DateTime value={subscription.periodEnd} dateOnly />.</p>}
              {limited.length ? limited.slice(0, 4).map((use) => <UseBar key={use.key} use={use} />) : <p style={{ margin: 0 }}>{plan.name} has no limits.</p>}
              {testMode(billingSetup()) && <p className="ui-muted" style={{ margin: 0 }}>Payments are in test mode.</p>}
            </Stack>
          </Card>
          <Card title="Who sees what">
            <Stack gap={3}>
              <p style={{ margin: 0 }}>Being in the company opens nobody’s mail. Each mailbox has its own people, and only they can read it. That is true for the owner too.</p>
              <p style={{ margin: 0 }}>To share a mailbox, open it and invite people on its Team screen.</p>
              <Row><LinkButton size="sm" href="/company/mailboxes">Mailboxes</LinkButton><LinkButton size="sm" href="/team">Team of this mailbox</LinkButton></Row>
            </Stack>
          </Card>
        </Grid>
      </Stack>
    </>
  );
}
