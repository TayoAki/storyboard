import { formatDuration, MIN_REPLIES_ONE, notEnough, type Spread } from "@app/core";
import { waitingReport, type ContactReport } from "@app/db";
import Link from "next/link";
import type { ReportContext } from "./context";
import { companyHref, count, dayOf, personHref, plural, shortDay, threadHref, when } from "./format";
import { Bar, Basis, Figure, NothingRead } from "./frame";
import { subjectsOf } from "./subjects";
import { Alert, Card, DescriptionList, EmptyState, Grid, LineChart, SimpleTable, Stack, StatCard } from "@/components/ui";

const KIND = { list: "Mail from this address is mostly newsletters or list mail.", automatic: "Mail from this address is mostly automatic.", self: "This is your own address.", person: "" } as const;

/** One person's report, or one company's. */
export async function ContactView({ context, report }: { context: ReportContext; report: ContactReport }) {
  const { db, account, state, range, period, now } = context;
  const working = state.useWorkingHours;
  const filter = report.by === "person" ? { person: report.value } : { domain: report.value };
  const [you, them] = await Promise.all([waitingReport(db, account.id, "you", now, { ...filter, limit: 10 }), waitingReport(db, account.id, "them", now, { ...filter, limit: 10 })]);
  const open = [...you.list.map((item) => ({ ...item, turn: "Yours" })), ...them.list.map((item) => ({ ...item, turn: "Theirs" }))].sort((a, b) => a.since.getTime() - b.since.getTime());
  const subjects = await subjectsOf(account, open.filter((item) => !item.subject).map((item) => item.threadId));
  const stat = (label: string, spread: Spread, inHours: boolean) => (
    <StatCard label={label} value={spread.enough ? formatDuration(spread.median!, inHours) : "–"} hint={spread.enough ? `middle half ${formatDuration(spread.low!, inHours)} to ${formatDuration(spread.high!, inHours)}, over ${plural(spread.n, "answer")}` : notEnough(spread.n, MIN_REPLIES_ONE)} />
  );
  const max = Math.max(1, ...report.people.flatMap((person) => [person.received, person.sent]));
  const domain = report.value.split("@")[1];
  const foot = <Basis range={range} count={report} state={state} define="replies" csv={`${report.by === "person" ? "person" : "company"}?period=${period}&of=${encodeURIComponent(report.value)}`} />;

  return (
    <Stack gap={6}>
      {report.kind && <Alert tone="info">{KIND[report.kind]} Response times are measured for mail between people only.</Alert>}
      {!range.covered ? <NothingRead /> : (
        <>
          <Grid min={210}>
            <StatCard label="Received" value={count(report.received)} hint={report.files > 0 ? `${plural(report.files, "file")} exchanged` : undefined} />
            <StatCard label="Sent" value={count(report.sent)} hint={`in ${plural(report.conversations, "conversation")}`} />
            {stat(working ? "You answer in (working time)" : "You answer in", report.yours, working)}
            {stat("They answer in", report.theirs, false)}
          </Grid>
          <Figure title="Emails per week" table={{ head: ["Week from", "Received", "Sent"], rows: report.weeks.map((week) => [shortDay(week.week), week.received, week.sent]) }} foot={foot}>
            <LineChart label={`Emails per week with ${report.value}`} labels={report.weeks.map((week) => shortDay(week.week))} series={[{ name: "Received", values: report.weeks.map((week) => week.received) }, { name: "Sent", values: report.weeks.map((week) => week.sent) }]} />
          </Figure>
          {report.by === "domain" && (
            <Card title="People there" footer={foot}>
              <SimpleTable caption={`People at ${report.value}`} columns={[{ header: "Person" }, { header: "Received", align: "right" }, { header: "Sent", align: "right" }]}
                rows={report.people.map((person) => ({ key: person.email, cells: [<span key="p" style={{ overflowWrap: "anywhere" }}><Link href={`${personHref(person.email)}?period=${period}`}>{person.name ?? person.email}</Link>{person.name && <div className="ui-muted">{person.email}</div>}</span>, <Bar key="r" value={person.received} max={max} />, <Bar key="s" value={person.sent} max={max} />] }))} />
            </Card>
          )}
        </>
      )}
      <Card title="Still open" description="Conversations where an answer is missing, whatever the period.">
        {open.length === 0 ? <EmptyState compact icon="check-circle" title="Nothing is open" /> : (
          <SimpleTable caption="Open conversations" columns={[{ header: "Conversation" }, { header: "Whose turn" }, { header: "For", align: "right" }]}
            rows={open.map((item) => ({ key: `${item.turn}${item.threadId}`, cells: [<Link key="t" href={threadHref(item.threadId)}>{item.subject ?? subjects.get(item.threadId) ?? "Open conversation"}</Link>, item.turn, formatDuration((now.getTime() - item.since.getTime()) / 1000)] }))} />
        )}
      </Card>
      <Card title={report.by === "person" ? "About this person" : "About this company"}>
        <DescriptionList items={[
          { term: "First email", detail: `${when(report.first, state.timezone)}${state.completeAll ? "" : " (older mail has not been read)"}` }, { term: "Latest email", detail: dayOf(report.last, state.timezone) },
          ...(report.by === "person" && domain ? [{ term: "Address", detail: <>{report.value} · <Link href={`${companyHref(domain)}?period=${period}`}>{domain}</Link></> }] : []),
        ]} />
      </Card>
    </Stack>
  );
}
