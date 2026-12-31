import { getDb, getLead, listEnrollments, listLeadStages, listLostReasons, listPeopleNotes, listSequences, peopleTimeline } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EnrollmentBadge } from "@/components/leads/bits";
import { leadFormData } from "@/components/leads/form-data";
import { LeadActions } from "@/components/leads/LeadActions";
import { History } from "@/components/people/bits";
import type { Params } from "@/components/people/filter";
import { day, daysSince, money, plainDay, plural, todayIn } from "@/components/people/format";
import { Notes } from "@/components/people/Notes";
import { pageOf, timezoneOf } from "@/components/people/page-data";
import { Alert, Badge, Card, DescriptionList, Grid, LinkButton, PageHeader, Pagination, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const PAGE = 40;

/** One lead: where it stands, what comes next, and everything that happened since it came in. */
export default async function LeadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Params> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const lead = await getLead(db, account.id, (await params).id);
  if (!lead) notFound();
  const about = { type: "lead" as const, id: lead.id };
  const page = pageOf(await searchParams);
  const [stages, reasons, sequences, form, notes, { entries, total }, { people }, tz] = await Promise.all([
    listLeadStages(db, account.id), listLostReasons(db, account.id), listSequences(db, account.id), leadFormData(account.id, lead.id), listPeopleNotes(db, account.id, about), peopleTimeline(db, account.id, lead.contactId, { leadId: lead.id, page, pageSize: PAGE }), listEnrollments(db, account.id, { contactId: lead.contactId }), timezoneOf(account),
  ]);
  const late = lead.kind === "open" && lead.nextStepOn !== null && lead.nextStepOn < todayIn(tz);
  const live = people.find((entry) => ["active", "drafted", "held"].includes(entry.status));

  return (
    <>
      <PageHeader eyebrow={<Link href="/leads">Leads</Link>} title={lead.title} description={<><Link href={`/people/${lead.contactId}`}>{lead.contactName ?? lead.email}</Link>{lead.companyId ? <> at <Link href={`/people/companies/${lead.companyId}`}>{lead.companyName}</Link></> : null}</>}
        actions={<LeadActions lead={lead} stages={stages} reasons={reasons} sequences={sequences.filter((entry) => entry.status !== "archived").map(({ id, name }) => ({ id, name }))} form={form} />} />
      <Stack gap={5}>
        {live && (live.status === "drafted" || live.status === "held") && <Alert tone={live.status === "held" ? "bad" : "warn"} title={live.status === "held" ? "The sequence needs your answer" : "A sequence left a draft for you"} actions={<LinkButton size="sm" href={`/leads/sequences/people/${live.id}`}>Look at it</LinkButton>}>{live.sequenceName}</Alert>}
        <Grid min={300}>
          <Card fill title="Where it stands">
            <DescriptionList items={[
              { term: "Stage", detail: <span><Badge tone={lead.kind === "won" ? "good" : lead.kind === "lost" ? "neutral" : "info"}>{lead.stageName}</Badge> <span className="ui-muted">{daysSince(lead.stageSince)}</span></span> }, { term: "Value", detail: money(lead.valueCents, lead.currency) }, { term: "Owner", detail: lead.ownerName ?? "Nobody yet" },
              { term: "Next step", detail: lead.nextStep || lead.nextStepOn ? <span>{lead.nextStep} {lead.nextStepOn && <Badge tone={late ? "bad" : "neutral"}>{late ? "Late: " : ""}{plainDay(lead.nextStepOn)}</Badge>}</span> : "None" },
              ...(lead.kind === "lost" ? [{ term: "Lost because", detail: <span style={{ whiteSpace: "pre-wrap" }}>{[lead.lostReason ?? "No reason given", lead.lostNote].filter(Boolean).join("\n")}</span> }] : []),
            ]} />
          </Card>
          <Card fill title="How it came in">
            <DescriptionList items={[
              { term: "Source", detail: lead.source }, { term: "Came in", detail: day(lead.createdAt, tz) }, ...(lead.ruleId ? [{ term: "Found by", detail: <Link href={`/rules/${lead.ruleId}`}>{lead.ruleName}</Link> }] : []),
              ...(lead.messageId ? [{ term: "First email", detail: <Link href={`/rules/explain/${encodeURIComponent(lead.messageId)}`}>Why it became a lead</Link> }] : []),
              { term: "Automatic emails", detail: lead.trusted ? `Allowed, to ${lead.trustedEmail}. It came from a trusted form tool.` : "Sequences only leave drafts for you. It did not come from a trusted form tool." },
              ...form.fields.filter((field) => field.value).map((field) => ({ term: field.name, detail: field.value })),
            ]} />
          </Card>
        </Grid>
        {people.length > 0 && (
          <Card title="Sequences">
            <Stack gap={3} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>{people.map((entry) => <li key={entry.id}><Row gap={2}><Link href={`/leads/sequences/people/${entry.id}`}>{entry.sequenceName}</Link><EnrollmentBadge person={entry} /></Row></li>)}</Stack>
          </Card>
        )}
        <Notes about={about} notes={notes} tz={tz} />
        <Card title="Timeline" description="What arrived, what went out, and every change since it came in."><History entries={entries} tz={tz} /></Card>
        {total > PAGE && <Pagination page={page} pageCount={Math.ceil(total / PAGE)} hrefFor={(next) => `/leads/${lead.id}?page=${next}`} summary={plural(total, "entry", "entries")} />}
      </Stack>
    </>
  );
}
