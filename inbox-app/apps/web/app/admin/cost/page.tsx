import { lengthLabel } from "@app/core";
import { getDb, serviceCost } from "@app/db";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { Lines } from "@/components/admin/Charts";
import { MailboxLink, None } from "@/components/admin/Bits";
import { PriceForm } from "@/components/admin/Forms";
import { PeriodLinks } from "@/components/admin/PeriodLinks";
import { ReasonButton } from "@/components/admin/ReasonButton";
import { daysOf, requireOperator, type Search } from "@/components/admin/server";
import { cost, count, dollars, shortDay } from "@/components/admin/text";
import { Alert, Card, EmptyState, Grid, Section, SimpleTable, Stack, StatCard } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "AI cost · Admin" };
const right = "right" as const;
const USE = [{ header: "Calls", align: right }, { header: "Tokens in", align: right }, { header: "Tokens out", align: right }, { header: "Cost", align: right }];
type Line = { calls: number; tokensIn: number; tokensOut: number; cost: number | null; complete: boolean };
const cells = (line: Line) => [count(line.calls), count(line.tokensIn), count(line.tokensOut), cost(line)];

export default async function AdminCostPage({ searchParams }: { searchParams: Search }) {
  await requireOperator();
  const days = daysOf((await searchParams).days);
  const data = await serviceCost(getDb(), days);
  const unpriced = data.models.filter((model) => !model.price).map((model) => model.model);
  return (
    <>
      <AdminHeader title="AI cost" description={`What the AI used for all mailboxes in the last ${days} days. Days are in UTC.`} actions={<PeriodLinks path="/admin/cost" days={days} />} />
      <Stack gap={6}>
        {data.total.calls === 0 ? <EmptyState icon="zap" title={`No AI was used in the last ${days} days`} /> : (
          <>
            <Grid min={170}>
              <StatCard label="Cost" value={cost(data.total)} hint={data.total.cost === null ? "no model has a price" : data.total.complete ? "from your prices" : "some models have no price"} />
              <StatCard label="Calls" value={count(data.total.calls)} />
              <StatCard label="Tokens in" value={count(data.total.tokensIn)} />
              <StatCard label="Tokens out" value={count(data.total.tokensOut)} />
            </Grid>
            {unpriced.length > 0 && <Alert tone="info" title="Some models have no price">Prices are never guessed. Set one below for {unpriced.join(", ")}.</Alert>}
            <Card>
              {data.total.cost === null
                ? <Lines title="Tokens per day" label="Tokens per day" labels={data.days.map((day) => shortDay(day.day))} series={[{ name: "Tokens", values: data.days.map((day) => day.tokens) }]} />
                : <Lines title="Cost per day" label="Cost per day in dollars" labels={data.days.map((day) => shortDay(day.day))} series={[{ name: "Cost", values: data.days.map((day) => day.cost ?? 0) }]} format="dollars" />}
            </Card>
            <Section title="By model"><SimpleTable caption="By model" columns={[{ header: "Model" }, ...USE]} rows={data.models.map((row) => ({ key: row.model, cells: [row.model, ...cells(row)] }))} /></Section>
            <Section title="By feature"><SimpleTable caption="By feature" columns={[{ header: "Feature" }, ...USE]} rows={data.features.map((row) => ({ key: row.name, cells: [row.name, ...cells(row)] }))} /></Section>
            <Section title="By mailbox" description="The 20 that used most."><SimpleTable caption="By mailbox" columns={[{ header: "Mailbox" }, ...USE]} rows={data.mailboxes.map((row) => ({ key: row.mailboxId, cells: [<MailboxLink key="m" id={row.mailboxId} />, ...cells(row)] }))} /></Section>
          </>
        )}
        {data.notetaker.calls > 0 && <Section title="The notetaker" description="Paid to Recall.ai for each hour, on top of the above. See their price list."><Grid min={170}><StatCard label="Calls" value={count(data.notetaker.calls)} /><StatCard label="Time listened" value={lengthLabel(data.notetaker.seconds)} /></Grid></Section>}
        <Section title="Prices">
          <Stack gap={4}>
            <SimpleTable
              caption="Prices per million tokens" empty={<None>No prices yet.</None>} columns={[{ header: "Model" }, { header: "Input", align: right }, { header: "Output", align: right }, { header: "", align: right }]}
              rows={data.prices.map((price) => ({ key: price.model, cells: [price.model, dollars(price.inputPerMillion), dollars(price.outputPerMillion), <ReasonButton key="x" size="sm" variant="ghost" url="/api/admin/prices" method="DELETE" body={{ model: price.model }} title={`Remove the price of ${price.model}?`} confirm="Remove price" done="Price removed">Remove</ReasonButton>] }))}
            />
            <PriceForm models={data.models.map((model) => model.model)} />
          </Stack>
        </Section>
      </Stack>
    </>
  );
}
