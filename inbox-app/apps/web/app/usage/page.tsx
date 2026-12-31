import { getDb, listModelPrices, usage } from "@app/db";
import { Alert, Card, EmptyState, Grid, LineChart, LinkButton, PageHeader, Section, SimpleTable, Stack, StatCard } from "@/components/ui";
import { count, dollars, percent, shortDay } from "@/components/insights/format";
import { ModelPrices } from "@/components/insights/ModelPrices";
import { ChartBox } from "@/components/insights/ChartBox";
import { PeriodPicker } from "@/components/insights/PeriodPicker";
import { parsePeriod, rangeFor } from "@/components/insights/range";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function UsagePage({ searchParams }: { searchParams: Promise<{ days?: string | string[] }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const period = parsePeriod((await searchParams).days);
  const range = await rangeFor(account.id, period);
  const db = getDb();
  const [data, prices] = await Promise.all([usage(db, range), listModelPrices(db, account.id)]);
  const { totals } = data;
  const unpriced = data.models.filter((model) => model.price === null).map((model) => model.model);
  const active = data.days.filter((day) => day.emails > 0).reverse();
  const matched = totals.modelCalls + totals.withoutModel;

  const costHint =
    data.models.length === 0 ? "no AI was used" : totals.cost === null ? "add a price below to see cost" : totals.costComplete ? "from your prices" : `not counting ${unpriced.join(", ")}`;

  return (
    <>
      <PageHeader
        title="Usage"
        description={`AI tokens used over the last ${period} days, counted from the record of each decision. Days are in ${range.timezone} time.`}
        actions={<PeriodPicker value={period} />}
      />
      <Stack gap={6}>
        <Grid min={180}>
          <StatCard label="Tokens in" value={count(totals.tokensIn)} hint="sent to the model" />
          <StatCard label="Tokens out" value={count(totals.tokensOut)} hint="written by the model" />
          <StatCard label="Emails that used AI" value={count(totals.modelCalls)} hint={`of ${count(totals.emails)} processed`} />
          <StatCard label="AI calls avoided" value={count(totals.withoutModel)} hint={matched === 0 ? "emails matched without a model" : `${percent(totals.withoutModel, matched)} of emails that used a rule or AI`} />
          <StatCard label="Cost" value={totals.cost === null ? "Unknown" : `${dollars(totals.cost)}${totals.costComplete ? "" : "+"}`} hint={costHint} />
        </Grid>

        {data.models.length > 0 && unpriced.length > 0 && (
          <Alert tone="info" title={totals.cost === null ? "Cost is not shown yet" : "Cost is incomplete"}>
            This app does not guess prices. Add what you pay per million tokens for {unpriced.join(", ")} in the table below and the cost appears.
          </Alert>
        )}

        {totals.emails === 0 ? (
          <EmptyState
            icon="zap"
            title={`No emails were processed in the last ${period} days`}
            description="Token use is recorded with every email the rules look at. Send a test email to see it here."
            action={<LinkButton href="/sandbox">Send a test email</LinkButton>}
          />
        ) : (
          <Card>
            {totals.tokensIn + totals.tokensOut === 0 ? (
              <EmptyState compact icon="check-circle" title="No tokens used" description={`All ${count(totals.emails)} emails in this period were decided without AI.`} />
            ) : (
              <ChartBox>
                <LineChart
                label="Tokens per day"
                title="Tokens per day"
                labels={data.days.map((day) => shortDay(day.day))}
                series={[
                  { name: "Tokens in", values: data.days.map((day) => day.tokensIn) },
                  { name: "Tokens out", values: data.days.map((day) => day.tokensOut) },
                ]}
              />
              </ChartBox>
            )}
          </Card>
        )}

        <Section title="By model" description="Prices are yours to enter, in US dollars per million tokens. Nothing is assumed.">
          <Card flush>
            <ModelPrices models={data.models} prices={prices} />
          </Card>
        </Section>

        <Section
          title="By day"
          description="Days with at least one email, newest first. The download has every day of the period."
          actions={
            <LinkButton href={`/api/usage/export?days=${period}`} size="sm" icon="download" download>
              Download CSV
            </LinkButton>
          }
        >
          <Card flush>
            <SimpleTable
              caption="Usage per day"
              columns={[
                { header: "Day" }, { header: "Emails", align: "right" }, { header: "Used AI", align: "right" }, { header: "AI avoided", align: "right" },
                { header: "Tokens in", align: "right" }, { header: "Tokens out", align: "right" }, { header: "Cost", align: "right" },
              ]}
              rows={active.map((day) => ({
                key: day.day,
                cells: [
                  shortDay(day.day), count(day.emails), count(day.modelCalls), count(day.withoutModel), count(day.tokensIn), count(day.tokensOut),
                  day.modelCalls === 0 ? "$0.00" : day.cost === null ? <span className="ui-muted">Unknown</span> : `${dollars(day.cost)}${day.costComplete ? "" : "+"}`,
                ],
              }))}
              empty={<EmptyState compact title="No days with email in this period" />}
            />
          </Card>
          {data.models.length > 0 && totals.cost !== null && !totals.costComplete && (
            <p className="ui-muted" style={{ marginTop: "var(--s-2)" }}>
              A “+” means the day also used a model that has no price yet, so the real cost is higher.
            </p>
          )}
        </Section>
      </Stack>
    </>
  );
}
