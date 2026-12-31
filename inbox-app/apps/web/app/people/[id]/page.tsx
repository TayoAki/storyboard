import { fieldValues, getDb, getPerson, listEnrollments, listLeads, listPeopleNotes, listPeopleTags, peopleTimeline, peopleWeeks } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EnrollmentBadge } from "@/components/leads/bits";
import { History, OwesBadge, SOURCE_WORDS } from "@/components/people/bits";
import { day, money, personName, weekLabel } from "@/components/people/format";
import { Notes } from "@/components/people/Notes";
import { timezoneOf } from "@/components/people/page-data";
import { PersonActions, TagEditor } from "@/components/people/PersonActions";
import { Alert, Badge, Card, DescriptionList, EmptyState, Grid, Grow, LineChart, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** One person: who they are, where things stand, and what happened lately. */
export default async function PersonPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const person = await getPerson(db, account.id, (await params).id);
  if (!person) notFound();
  const about = { type: "contact" as const, id: person.id };
  const [fields, notes, { entries, total }, weeks, { leads }, { people: sequences }, tags, tz] = await Promise.all([
    fieldValues(db, account.id, about), listPeopleNotes(db, account.id, about), peopleTimeline(db, account.id, person.id, { pageSize: 12 }), peopleWeeks(db, account.id, { contactId: person.id }), listLeads(db, account.id, { contactId: person.id }),
    listEnrollments(db, account.id, { contactId: person.id }), listPeopleTags(db, account.id), timezoneOf(account),
  ]);
  const wrote = weeks.some((week) => week.received + week.sent > 0);
  const list = { listStyle: "none", margin: 0, padding: 0 } as const;

  return (
    <>
      <PageHeader eyebrow={<Link href="/people">People</Link>} title={personName(person)} description={[person.jobTitle, person.companyName].filter(Boolean).join(", ") || undefined} actions={<PersonActions person={person} />} />
      <Stack gap={5}>
        {person.blocked && <Alert tone="warn" title="On the do-not-contact list" actions={<LinkButton size="sm" href={`/people/do-not-contact?q=${encodeURIComponent(person.email)}`}>See why</LinkButton>}>No sequence writes to them. You still can.</Alert>}
        <Row gap={3}><TagEditor personId={person.id} tags={person.tags} all={tags} /><OwesBadge owes={person.owes} link /></Row>
        <Grid min={320}>
          <Card fill title="Details" actions={<LinkButton size="sm" href={`/people/${person.id}/edit`}>Edit</LinkButton>}>
            <DescriptionList items={[
              { term: person.emails.length > 1 ? "Addresses" : "Address", detail: <span style={{ overflowWrap: "anywhere" }}>{person.emails.map((email, i) => <span key={email} style={{ display: "block" }}>{email}{i === 0 && person.emails.length > 1 ? <span className="ui-muted"> main</span> : null}</span>)}</span> },
              ...(person.companyId ? [{ term: "Company", detail: <Link href={`/people/companies/${person.companyId}`}>{person.companyName}</Link> }] : []),
              ...(person.phone ? [{ term: "Phone", detail: person.phone }] : []),
              ...fields.filter((field) => field.value).map((field) => ({ term: field.name, detail: <span style={{ overflowWrap: "anywhere" }}>{field.type === "yes_no" ? (field.value === "yes" ? "Yes" : "No") : field.value}</span> })),
              { term: "First contact", detail: day(person.firstAt, tz) }, { term: "Last contact", detail: day(person.lastAt, tz) }, { term: "Emails", detail: `${person.emailsIn} received, ${person.emailsOut} sent` }, { term: "How they got here", detail: SOURCE_WORDS[person.source] },
            ]} />
          </Card>
          <Card fill title="Emails per week">
            {wrote ? <LineChart height={210} label={`Emails with ${personName(person)} per week, last 12 weeks`} labels={weeks.map((week) => weekLabel(week.start))} series={[{ name: "Received", values: weeks.map((week) => week.received) }, { name: "Sent", values: weeks.map((week) => week.sent) }]} /> : <EmptyState compact icon="mail" title="No emails in the last 12 weeks" />}
          </Card>
        </Grid>
        <Grid min={320}>
          <Card fill title="Leads" actions={<LinkButton size="sm" href={`/leads/new?person=${person.id}`}>New lead</LinkButton>}>
            {leads.length === 0 ? <EmptyState compact icon="star" title="No leads" /> : (
              <Stack gap={3} as="ul" style={list}>
                {leads.map((lead) => <li key={lead.id}><Row gap={2}><Grow><Link href={`/leads/${lead.id}`}>{lead.title}</Link><div className="ui-muted">{lead.valueCents === null ? lead.source : `${money(lead.valueCents, lead.currency)} · ${lead.source}`}</div></Grow><Badge tone={lead.kind === "won" ? "good" : lead.kind === "lost" ? "neutral" : "info"}>{lead.stageName}</Badge></Row></li>)}
              </Stack>
            )}
          </Card>
          <Card fill title="Sequences">
            {sequences.length === 0 ? <EmptyState compact icon="clock" title="Not in a sequence" description="Add people from a sequence’s own page." /> : (
              <Stack gap={3} as="ul" style={list}>
                {sequences.map((entry) => <li key={entry.id}><Row gap={2}><Grow><Link href={`/leads/sequences/people/${entry.id}`}>{entry.sequenceName}</Link><div className="ui-muted">Since {day(entry.startedAt, tz)}</div></Grow><EnrollmentBadge person={entry} /></Row></li>)}
              </Stack>
            )}
          </Card>
        </Grid>
        <Notes about={about} notes={notes} tz={tz} />
        <Card title="Latest" footer={total > entries.length ? <Link href={`/people/${person.id}/history`}>Everything ({total})</Link> : undefined}><History entries={entries} tz={tz} /></Card>
      </Stack>
    </>
  );
}
