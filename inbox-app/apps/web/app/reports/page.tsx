import { formatDuration, MIN_REPLIES, notEnough } from "@app/core";
import { answersIn, binVolume, countRange, inboxDays, periodRange, replyReport, volumePerDay, waitingReport } from "@app/db";
import Link from "next/link";
import { openReport, type Search } from "@/components/reports/context";
import { count, plural, shortDay } from "@/components/reports/format";
import { Basis, Figure, NothingRead, ReportHead, ReportsOff } from "@/components/reports/frame";
import { BarChart, Card, Grid, LinkButton, Section, Stack, StatCard } from "@/components/ui";

export const dynamic = "force-dynamic";

const GROUPS = [
  { title: "How much and when", links: [["/reports/volume", "Volume", "Received and sent, by kind of mail"], ["/reports/busy", "Busiest times", "Days and hours of the week"], ["/reports/inbox-size", "Inbox size", "Counted once a day"], ["/reports/compare", "Compare", "Week by week, month by month"]] },
  { title: "How fast", links: [["/reports/replies", "Your response time", "Median and spread"], ["/reports/received", "Others’ response time", "How long you wait for people"], ["/reports/waiting", "Longest waiting", "Conversations without an answer"], ["/reports/goals", "Goals", "Such as “answer within a day”"]] },
  { title: "With whom", links: [["/reports/people", "People", "Who you write with most"], ["/reports/companies", "Companies", "The same by company"], ["/reports/categories", "Categories", "By your own sender categories"], ["/reports/subscriptions", "Newsletters and lists", "What you are subscribed to"]] },
  { title: "In what", links: [["/reports/conversations", "Conversations", "How long they get"], ["/reports/attachments", "Attachments", "Files, sizes and kinds"]] },
  { title: "Yours", links: [["/reports/saved", "Saved reports", "Print them, or get them by email"], ["/reports/settings", "Settings", "Working hours, or turn reports off"], ["/reports/definitions", "How things are measured", "Every figure in plain words"]] },
] as const;

export default async function ReportsPage({ searchParams }: { searchParams: Search }) {
  const context = await openReport(searchParams);
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const { db, account, state, range, period, now } = context;
  const working = state.useWorkingHours;
  const [total, days, mine, theirs, waiting, inbox] = await Promise.all([
    countRange(db, range), volumePerDay(db, range), answersIn(db, range, "you", state), answersIn(db, range, "them", state), waitingReport(db, account.id, "you", now, { limit: 1 }), inboxDays(db, account.id, periodRange(account.id, state, period, now).asked),
  ]);
  const yours = replyReport(mine, range, working).spread;
  const others = replyReport(theirs, range, false).spread;
  const { by, bins } = binVolume(days);
  const size = inbox.at(-1);
  const query = `?period=${period}`;

  return (
    <>
      <ReportHead title="Email reports" description="Your mailbox in figures, from the app’s own records." context={context} path="/reports" />
      <Stack gap={6}>
        {!range.covered ? <NothingRead /> : (
          <>
            <Stack gap={3}>
              <Grid min={210}>
                <StatCard label="Received" value={count(total.received)} hint={`${count(total.people)} from people`} />
                <StatCard label="Sent" value={count(total.sent)} hint={`in ${plural(total.conversations, "conversation")}`} />
                <StatCard label={working ? "Your median response, working time" : "Your median response"} value={yours.enough ? formatDuration(yours.median!, working) : "–"} hint={yours.enough ? `over ${plural(yours.n, "answer")}` : notEnough(yours.n, MIN_REPLIES)} />
                <StatCard label="Others’ median response" value={others.enough ? formatDuration(others.median!) : "–"} hint={others.enough ? `over ${plural(others.n, "answer")}` : notEnough(others.n, MIN_REPLIES)} />
                <StatCard label="Waiting for you" value={count(waiting.total)} hint="conversations right now" />
                <StatCard label="Inbox" value={size ? `${count(size.conversations)}${size.capped ? "+" : ""}` : "–"} hint={size ? `conversations on ${shortDay(size.day)}${size.sample ? ", sample" : ""}` : "Not measured yet"} />
              </Grid>
              <Basis range={range} count={total} state={state} define="coverage" csv={`overview${query}`} />
            </Stack>
            <Figure title={`Emails received per ${by}`} table={{ head: [by === "week" ? "Week from" : "Day", "Received", "Sent"], rows: bins.map((bin) => [shortDay(bin.from), bin.received, bin.sent]) }} foot={<Basis range={range} count={total} state={state} define="mail" note={by === "week" ? "The first and last week can be shorter than seven days." : undefined} />}>
              <BarChart label={`Emails received per ${by}`} data={bins.map((bin) => ({ label: shortDay(bin.from), value: bin.received }))} />
            </Figure>
          </>
        )}
        <Section title="All reports" className="rep-screen" actions={<LinkButton size="sm" href="/reports/coverage">What is covered</LinkButton>}>
          <Grid min={270}>
            {GROUPS.map((group) => (
              <Card key={group.title} title={group.title} fill>
                <ul className="rep-links">
                  {group.links.map(([href, label, text]) => <li key={href}><Link href={["/reports/settings", "/reports/definitions", "/reports/saved", "/reports/goals", "/reports/waiting", "/reports/compare"].includes(href) ? href : `${href}${query}`}>{label}</Link><div className="ui-muted">{text}</div></li>)}
                </ul>
              </Card>
            ))}
          </Grid>
        </Section>
      </Stack>
    </>
  );
}
