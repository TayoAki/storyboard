import { fieldValues, getCompany, getDb, listLeads, listPeople, listPeopleNotes, peopleWeeks } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CompanyDialog, DeleteCompany } from "@/components/people/CompanyDialog";
import type { Params } from "@/components/people/filter";
import { day, money, plural, weekLabel } from "@/components/people/format";
import { Notes } from "@/components/people/Notes";
import { filterChoices, pageOf, timezoneOf } from "@/components/people/page-data";
import { PeopleTable } from "@/components/people/PeopleTable";
import { Badge, Card, DescriptionList, EmptyState, Grid, Grow, LineChart, PageHeader, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** One company: its people, leads and notes, and how much mail goes back and forth. */
export default async function CompanyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Params> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const company = await getCompany(db, account.id, (await params).id);
  if (!company) notFound();
  const about = { type: "company" as const, id: company.id };
  const page = pageOf(await searchParams);
  const filter = { companyId: company.id };
  const [fields, notes, weeks, { leads }, { people, total }, choices, tz] = await Promise.all([
    fieldValues(db, account.id, about), listPeopleNotes(db, account.id, about), peopleWeeks(db, account.id, { companyId: company.id }), listLeads(db, account.id, { companyId: company.id }), listPeople(db, account.id, filter, { page }), filterChoices(account.id), timezoneOf(account),
  ]);
  return (
    <>
      <PageHeader eyebrow={<Link href="/people/companies">Companies</Link>} title={company.name} description={company.domain ?? undefined} actions={<><CompanyDialog company={company} fields={fields} /><DeleteCompany id={company.id} name={company.name} people={company.people} /></>} />
      <Stack gap={5}>
        <Grid min={320}>
          <Card fill title="Details">
            <DescriptionList items={[
              ...(company.about ? [{ term: "About", detail: <span style={{ whiteSpace: "pre-wrap" }}>{company.about}</span> }] : []), { term: "People", detail: company.people }, { term: "Emails", detail: `${company.emailsIn.toLocaleString("en")} received, ${company.emailsOut.toLocaleString("en")} sent` }, { term: "Last contact", detail: day(company.lastAt, tz) },
              ...fields.filter((field) => field.value).map((field) => ({ term: field.name, detail: field.value })),
            ]} />
          </Card>
          <Card fill title="Emails per week">
            {weeks.some((week) => week.received + week.sent > 0) ? <LineChart height={210} label={`Emails with ${company.name} per week, last 12 weeks`} labels={weeks.map((week) => weekLabel(week.start))} series={[{ name: "Received", values: weeks.map((week) => week.received) }, { name: "Sent", values: weeks.map((week) => week.sent) }]} /> : <EmptyState compact icon="mail" title="No emails in the last 12 weeks" />}
          </Card>
        </Grid>
        <PeopleTable key={page} title={plural(total, "person here", "people here")} people={people} total={total} page={page} filter={filter} sort="last" choices={choices} tz={tz} fixed={{ base: `/people/companies/${company.id}` }} exportHref={`/api/people/export?company=${company.id}`} empty={<EmptyState compact icon="users" title="Nobody here" />} />
        {leads.length > 0 && (
          <Card title="Leads">
            <Stack gap={3} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {leads.map((lead) => <li key={lead.id}><Row gap={2}><Grow><Link href={`/leads/${lead.id}`}>{lead.title}</Link><div className="ui-muted">{lead.contactName ?? lead.email}{lead.valueCents === null ? "" : ` · ${money(lead.valueCents, lead.currency)}`}</div></Grow><Badge tone={lead.kind === "won" ? "good" : lead.kind === "lost" ? "neutral" : "info"}>{lead.stageName}</Badge></Row></li>)}
            </Stack>
          </Card>
        )}
        <Notes about={about} notes={notes} tz={tz} />
      </Stack>
    </>
  );
}
