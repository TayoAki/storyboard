import { everyText, limitsFor, moneyText, overAfterChange, type BillingPlan } from "@app/core";
import { mayTry, planForSale, PREVIEW_MINUTES, previewPlanChange } from "@app/db";
import { notFound } from "next/navigation";
import { BuyForm, ChangePlanButton, RefreshButton } from "@/components/billing/Actions";
import { AmountTable, BillingHeader, OverList, PlanLines, StripeProblemNote } from "@/components/billing/Parts";
import { Alert, Card, EmptyState, Grid, LinkButton, Row, Stack } from "@/components/ui";
import { planCost, sellingPage } from "@/lib/billing";

export const dynamic = "force-dynamic";
export const metadata = { title: "Choose a plan · Plan and billing · Inbox app" };
type Page = NonNullable<Awaited<ReturnType<typeof sellingPage>>>;

export default async function PlanPage({ params }: { params: Promise<{ id: string }> }) {
  const page = await sellingPage();
  if (!page) return null;
  const plan = planForSale(page.context.setup, (await params).id);
  if (!plan) notFound();
  const { subscription } = page;
  const body = !page.admin ? <EmptyState icon="lock" title="Only the owner and admins can choose a plan" />
    : subscription && page.bought!.id === plan.id ? <EmptyState icon="star" title="This is your plan" description="There is nothing to change." action={<LinkButton href="/billing">Back to the overview</LinkButton>} />
    : subscription && !page.pays ? <EmptyState icon="lock" title={`${page.payerName} pays for the plan you have`} description="Only they can change it. You can cancel it, and buy one of your own when it has ended." action={<LinkButton href="/billing/plans">All plans</LinkButton>} />
    : subscription ? <Change page={page} plan={plan} /> : <Buy page={page} plan={plan} />;
  return (
    <>
      <BillingHeader page={page} eyebrow="Plans" title={subscription ? `Change to ${plan.name}` : `Buy ${plan.name}`} description={plan.summary} />
      {body}
    </>
  );
}

async function Buy({ page, plan }: { page: Page; plan: BillingPlan & { stripePrice: string } }) {
  const [cost, tries] = await Promise.all([planCost(page, plan), plan.trialDays ? mayTry(page.context.db, page.context.actor) : false]);
  if (!cost.ok) return <StripeProblemNote error={cost.error} />;
  const { currency, interval, intervalCount, active, taxBehavior } = cost.price;
  const free = tries ? plan.trialDays! : 0;
  if (!active) return <EmptyState icon="info" title="This plan cannot be bought just now" action={<LinkButton href="/billing/plans">All plans</LinkButton>} />;
  return (
    <Grid min={300}>
      <Card title="What you pay">
        <Stack gap={4}>
          {free > 0 && <p style={{ margin: 0 }}><strong style={{ fontSize: "1.5rem" }}>{free} days free</strong> <span className="ui-muted">then</span></p>}
          {cost.total !== null && <p style={{ margin: 0 }}><strong style={{ fontSize: free ? "1.25rem" : "1.5rem" }}>{moneyText(cost.total, currency)}</strong> <span className="ui-muted">{everyText(interval, intervalCount)}</span></p>}
          {plan.perPerson && <CostRows cost={cost} plan={plan} />}
          <p className="ui-muted" style={{ margin: 0 }}>{taxBehavior === "inclusive" ? "Tax is included." : page.context.setup.automaticTax ? "Tax may be added. Stripe shows the full amount before you pay." : "Stripe shows the full amount before you pay."} {free ? `Nothing is charged for ${free} days. If you do not cancel before they are over, the first payment is made then, and the plan renews by itself.` : "The first payment is made now, and the plan renews by itself until you cancel it."}</p>
          <BuyForm planId={plan.id} planName={plan.name} />
          <p className="ui-muted" style={{ margin: 0 }}>You pay on a page of Stripe. This app never sees your card. There you can also add a company name and tax number for the invoice.</p>
        </Stack>
      </Card>
      <Card title="What you get"><Stack gap={4}><PlanLines plan={plan} /><Over page={page} plan={plan} /></Stack></Card>
    </Grid>
  );
}

/** What the amount is made of, and what will change it. */
function CostRows({ cost, plan }: { cost: Extract<Awaited<ReturnType<typeof planCost>>, { ok: true }>; plan: BillingPlan }) {
  const { currency } = cost.price;
  return (
    <>
      <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
        {cost.rows.map((row) => <li key={row.key}>{row.count.toLocaleString("en")} {row.key === "people" ? (row.count === 1 ? "person" : "people") : row.count === 1 ? "extra mailbox" : "extra mailboxes"}{row.each !== null && `, ${moneyText(row.each, currency)} each`}</li>)}
      </ul>
      <p className="ui-muted" style={{ margin: 0 }}>The amount follows your company: it changes when somebody joins or leaves{plan.extraMailboxPrice ? `, and with each mailbox above ${plan.mailboxesPerPerson} for each person` : ""}. Stripe works out the days and puts the difference on the next invoice.</p>
    </>
  );
}

const Over = ({ page, plan }: { page: Page; plan: BillingPlan }) => (
  <OverList plan={plan.name} over={overAfterChange(limitsFor(plan, page.seats), Object.fromEntries(page.uses.map((use) => [use.key, use.used])) as Parameters<typeof overAfterChange>[1])} />
);

async function Change({ page, plan }: { page: Page; plan: BillingPlan & { stripePrice: string } }) {
  const [shown, cost] = await Promise.all([previewPlanChange(page.context, plan.id), planCost(page, plan)]);
  if (!shown.ok) return <Alert tone="warn" title="The plan cannot be changed now" actions={<LinkButton size="sm" href="/billing">Overview</LinkButton>}>{shown.error}</Alert>;
  const { preview } = shown;
  const then = cost.ok && cost.total !== null ? `${moneyText(cost.total, cost.price.currency)} ${everyText(cost.price.interval, cost.price.intervalCount)}` : null;
  return (
    <Stack gap={5}>
      <OverList over={shown.over} plan={plan.name} />
      <Grid min={300}>
        <Card title="What the change costs now">
          <Stack gap={4}>
            <AmountTable caption="Cost of the change" currency={preview.currency} lines={preview.lines} totals={[
              ...(preview.discount ? [{ text: "Discount", amount: -preview.discount }] : []), ...(preview.tax ? [{ text: "Tax", amount: preview.tax }] : []),
              { text: "To pay now", amount: preview.dueNow, strong: true },
            ]} />
            {preview.credit > 0 && <p style={{ margin: 0 }}>{moneyText(preview.credit, preview.currency)} is left over. Stripe keeps it as credit and takes it off your next invoices.</p>}
            {cost.ok && plan.perPerson && <CostRows cost={cost} plan={plan} />}
            {then && <p className="ui-muted" style={{ margin: 0 }}>After that {then}, before discounts and tax.</p>}
            <Row>
              <ChangePlanButton planId={plan.id} planName={plan.name} at={shown.at} dueNow={preview.dueNow} label={preview.dueNow > 0 ? `Change and pay ${moneyText(preview.dueNow, preview.currency)}` : "Change the plan"} />
              <RefreshButton>Work it out again</RefreshButton>
            </Row>
            <p className="ui-muted" style={{ margin: 0 }}>Paid with the payment method you have at Stripe. This cost counts for {PREVIEW_MINUTES} minutes. If the payment does not go through, you stay on the plan you have.</p>
          </Stack>
        </Card>
        <Card title={`What ${plan.name} gives you`}><PlanLines plan={plan} /></Card>
      </Grid>
    </Stack>
  );
}
