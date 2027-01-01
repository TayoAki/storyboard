import { actionsByType, emailsPerDay, getDb, leadEmails, reliability, insightRuleStats, matchInsights, type EmailDay } from "@app/db";
import Link from "next/link";
import { HelpLink } from "@/components/help/HelpLink";
import { Alert, BarChart, Card, EmptyState, Grid, LineChart, LinkButton, PageHeader, Section, SimpleTable, Stack, StatCard } from "@/components/ui";
import { count, percent, shortDay } from "@/components/insights/format";
import { MatchSection } from "@/components/insights/MatchSection";
import { PeriodPicker } from "@/components/insights/PeriodPicker";
import { parsePeriod, rangeFor } from "@/components/insights/range";
import { ReliabilitySection } from "@/components/insights/ReliabilitySection";
import { RuleTable } from "@/components/insights/RuleTable";
import { currentAccount } from "@/lib/account";
import { ACTION_LABEL } from "@/lib/labels";

export const dynamic = "force-dynamic";

const sum = (days: EmailDay[], pick: (day: EmailDay) => number) => days.reduce((total, day) => total + pick(day), 0);
const withoutAi = (day: EmailDay) => day.byCondition + day.byPattern + day.byConversation;
const decided = (day: EmailDay) => withoutAi(day) + day.byModel;

export default async function RuleResultsPage({ searchParams }: { searchParams: Promise<{ days?: string | string[] }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const period = parsePeriod((await searchParams).days);
  const range = await rangeFor(account.id, period);
  const db = getDb();
  const [days, rules, actions, leads, health, matching] = await Promise.all([
    emailsPerDay(db, range), insightRuleStats(db, range), actionsByType(db, range), leadEmails(db, range), reliability(db, range), matchInsights(db, range),
  ]);

  const labels = days.map((day) => shortDay(day.day));
  const total = sum(days, (day) => day.total);
  const auto = sum(days, (day) => day.auto);
  const approval = sum(days, (day) => day.approval);
  const noMatch = sum(days, (day) => day.noMatch);
  const rest = sum(days, (day) => day.failed + day.other);
  const failed = sum(days, (day) => day.failed);

  // The trend the plan cares about: is the share decided without AI growing? Compare the two halves of the period.
  const half = Math.floor(days.length / 2);
  const [earlier, later] = [days.slice(0, half), days.slice(half)];
  const share = (part: EmailDay[]) => ({ without: sum(part, withoutAi), all: sum(part, decided) });
  const [before, after, overall] = [share(earlier), share(later), share(days)];

  const actionsRun = actions.filter((action) => action.run > 0);
  const enabledCaps = [...new Set(leads.caps.filter((rule) => rule.enabled).map((rule) => rule.dailyCap))];
  const cap = enabledCaps.length === 1 ? enabledCaps[0]! : null;
  const peak = leads.perDay.reduce((best, day) => (day.sent > best.sent ? day : best), leads.perDay[0]!);

  return (
    <>
      <PageHeader
        eyebrow={<Link href="/insights">Analytics</Link>}
        title="Rule results"
        description={`What the rules did over the last ${period} days. Every number is counted from your own activity. Days are in ${range.timezone} time.`}
        actions={<><HelpLink article="insights-and-usage" /><PeriodPicker value={period} /></>}
      />
      <Stack gap={6}>
        {total === 0 ? (
          <EmptyState
            icon="chart"
            title={`No emails were processed in the last ${period} days`}
            description="Once email arrives, this screen shows how much was handled for you, how each decision was made and how each rule is doing."
            action={<LinkButton href="/sandbox">Send a test email</LinkButton>}
          />
        ) : (
          <>
            <Section title="Emails processed" description="Incoming emails only. Each email is counted once, on the day it arrived.">
              <Stack gap={4}>
                <Grid min={180}>
                  <StatCard label="Emails processed" value={count(total)} hint={`last ${period} days`} />
                  <StatCard label="Handled automatically" value={percent(auto, total)} hint={`${count(auto)} emails`} />
                  <StatCard label="Needed approval" value={percent(approval, total)} hint={`${count(approval)} emails`} />
                  <StatCard label="No rule matched" value={percent(noMatch, total)} hint={`${count(noMatch)} emails`} />
                </Grid>
                <Card>
                    <LineChart
                    label="Emails per day by what happened to them"
                    title="Emails per day"
                    labels={labels}
                    series={[
                      { name: "Handled automatically", values: days.map((day) => day.auto) },
                      { name: "Needed approval", values: days.map((day) => day.approval) },
                      { name: "No rule matched", values: days.map((day) => day.noMatch) },
                    ]}
                  />
                  {rest > 0 && (
                    <p className="ui-muted" style={{ marginTop: "var(--s-3)" }}>
                      Not in the chart: {count(failed)} where an action failed, and {count(rest - failed)} that matched a rule with nothing to do or are still in progress.
                    </p>
                  )}
                </Card>
              </Stack>
            </Section>

            <Section title="How decisions were made" description="A fixed condition or a learned pattern costs nothing and is instant. AI is the last resort, so the share decided without it should grow over time.">
              <Stack gap={4}>
                <Grid min={180}>
                  <StatCard label="Decided without AI" value={percent(overall.without, overall.all)} hint={`${count(overall.without)} of ${count(overall.all)} decisions`} />
                  <StatCard label={`First ${earlier.length} days`} value={percent(before.without, before.all)} hint={before.all === 0 ? "no decisions" : `without AI, of ${count(before.all)}`} />
                  <StatCard
                    label={`Latest ${later.length} days`}
                    value={percent(after.without, after.all)}
                    hint={after.all === 0 ? "no decisions" : `without AI, of ${count(after.all)}`}
                  />
                </Grid>
                <Card>
                    <LineChart
                    label="Decisions per day by how they were made"
                    title="Decisions per day"
                    labels={labels}
                    series={[
                      { name: "Fixed condition", values: days.map((day) => day.byCondition) },
                      { name: "Learned pattern", values: days.map((day) => day.byPattern) },
                      { name: "Same conversation", values: days.map((day) => day.byConversation) },
                      { name: "AI", values: days.map((day) => day.byModel) },
                    ]}
                  />
                  <p className="ui-muted" style={{ marginTop: "var(--s-3)" }}>
                    “AI” counts every email where a model was asked, including those where it found no matching rule. “Same conversation” counts emails that stayed with the rule that handled the one before.
                  </p>
                </Card>
              </Stack>
            </Section>

            <Section
              title="Rules"
              description="Undo rate and reject rate are the quality signal: a rule you often undo or reject is doing the wrong thing. Rates of 10% or more (on at least 5 cases) are flagged."
              actions={<LinkButton href="/rules" size="sm">Edit rules</LinkButton>}
            >
              <Card flush>
                <RuleTable rules={rules} />
              </Card>
            </Section>

            <MatchSection data={matching} />

            <Section title="Actions by type" description="Actions that ran on emails received in this period, including ones later undone.">
              {actionsRun.length === 0 ? (
                <Card>
                  <EmptyState compact icon="zap" title="No actions ran in this period" />
                </Card>
              ) : (
                <Grid min={300}>
                  <Card>
                      <BarChart label="Actions run by type" data={actionsRun.map((action) => ({ label: ACTION_LABEL[action.type] ?? action.type, value: action.run }))} />
                  </Card>
                  <Card flush>
                    <SimpleTable
                      caption="Actions by type"
                      columns={[{ header: "Action" }, { header: "Run", align: "right" }, { header: "Undone", align: "right" }, { header: "Needed approval", align: "right" }, { header: "Failed", align: "right" }]}
                      rows={actions.map((action) => ({
                        key: action.type,
                        cells: [ACTION_LABEL[action.type] ?? action.type, count(action.run), count(action.undone), count(action.neededApproval), count(action.failed)],
                      }))}
                    />
                  </Card>
                </Grid>
              )}
            </Section>
          </>
        )}

        <Section title="Lead emails" description="Emails sent to new leads, by the day they went out, against the daily cap that limits them.">
          {leads.caps.length === 0 && leads.total === 0 ? (
            <Card>
              <EmptyState compact icon="send" title="No lead rule yet" description="A lead rule emails new leads your fixed template. Its daily cap and what it sent will show here." action={<LinkButton href="/rules" size="sm">Open rules</LinkButton>} />
            </Card>
          ) : (
            <Stack gap={4}>
              <Grid min={180}>
                <StatCard label="Lead emails sent" value={count(leads.total)} hint={`last ${period} days`} />
                <StatCard label="Busiest day" value={peak.sent > 0 ? count(peak.sent) : "–"} hint={peak.sent > 0 ? shortDay(peak.day) : "nothing sent"} />
                <StatCard
                  label="Daily cap"
                  value={cap !== null ? count(cap) : enabledCaps.length === 0 ? "–" : enabledCaps.sort((a, b) => a - b).join(" / ")}
                  hint={enabledCaps.length === 0 ? "no lead rule is on" : leads.caps.filter((rule) => rule.enabled).map((rule) => `${rule.ruleName}: ${rule.dailyCap}`).join(", ")}
                />
              </Grid>
              <Card>
                  <LineChart
                  label="Lead emails sent per day against the daily cap"
                  title="Sent per day"
                  labels={labels}
                  series={[
                    { name: "Sent", values: leads.perDay.map((day) => day.sent) },
                    ...(cap !== null ? [{ name: "Daily cap", values: leads.perDay.map(() => cap) }] : []),
                  ]}
                />
                <p className="ui-muted" style={{ marginTop: "var(--s-3)" }}>
                  The cap counts all lead emails of the account in one day
                  {leads.capTimezone.replace(/^Etc\//, "") !== range.timezone.replace(/^Etc\//, "") ? `, and its day runs on ${leads.capTimezone} time, so a day here can differ slightly from the day the cap counted.` : "."}
                  {cap === null && enabledCaps.length > 1 ? " Your lead rules have different caps, so no single cap line is drawn." : ""}
                </p>
              </Card>
              {cap !== null && peak.sent >= cap && cap > 0 && (
                <Alert tone="warn" title="The cap was reached">
                  On {shortDay(peak.day)} the cap of {cap} was reached. Leads after that waited in the review queue.
                </Alert>
              )}
            </Stack>
          )}
        </Section>

        <ReliabilitySection health={health} period={period} />
      </Stack>
    </>
  );
}
