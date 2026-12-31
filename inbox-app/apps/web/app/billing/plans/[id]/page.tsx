import { everyText, moneyText, overAfterChange, type BillingPlan, type PlanLimits } from "@app/core";
import { billingAnswer, planForSale, PREVIEW_MINUTES, previewPlanChange } from "@app/db";
import { notFound } from "next/navigation";
import { BuyForm, ChangePlanButton, RefreshButton } from "@/components/billing/Actions";
import { AmountTable, BillingHeader, OverList, PlanLines, StripeProblemNote } from "@/components/billing/Parts";
import { Alert, Card, EmptyState, Grid, LinkButton, Row, Stack } from "@/components/ui";
import { sellingPage } from "@/lib/billing";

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
  const price = await billingAnswer(async () => ({ ok: true as const, price: await page.context.stripe.price(plan.stripePrice) }));
  if (!price.ok) return <StripeProblemNote error={price.error} />;
  const { amount, currency, interval, intervalCount, active, taxBehavior } = price.price;
  if (!active) return <EmptyState icon="info" title="This plan cannot be bought just now" action={<LinkButton href="/billing/plans">All plans</LinkButton>} />;
  return (
    <Grid min={300}>
      <Card title="What you pay">
        <Stack gap={4}>
          {amount !== null && <p style={{ margin: 0 }}><strong style={{ fontSize: "1.5rem" }}>{moneyText(amount, currency)}</strong> <span className="ui-muted">{everyText(interval, intervalCount)}</span></p>}
          <p className="ui-muted" style={{ margin: 0 }}>{taxBehavior === "inclusive" ? "Tax is included." : page.context.setup.automaticTax ? "Tax may be added. Stripe shows the full amount before you pay." : "Stripe shows the full amount before you pay."} The first payment is made now, and the plan renews by itself until you cancel it.</p>
          <BuyForm planId={plan.id} planName={plan.name} />
          <p className="ui-muted" style={{ margin: 0 }}>You pay on a page of Stripe. This app never sees your card. There you can also add a company name and tax number for the invoice.</p>
        </Stack>
      </Card>
      <Card title="What you get"><Stack gap={4}><PlanLines plan={plan} /><Over page={page} limits={plan.limits} name={plan.name} /></Stack></Card>
    </Grid>
  );
}

const Over = ({ page, limits, name }: { page: Page; limits: PlanLimits; name: string }) => (
  <OverList plan={name} over={overAfterChange(limits, Object.fromEntries(page.uses.map((use) => [use.key, use.used])) as Parameters<typeof overAfterChange>[1])} />
);

async function Change({ page, plan }: { page: Page; plan: BillingPlan & { stripePrice: string } }) {
  const [shown, price] = await Promise.all([previewPlanChange(page.context, plan.id), billingAnswer(async () => ({ ok: true as const, price: await page.context.stripe.price(plan.stripePrice) }))]);
  if (!shown.ok) return <Alert tone="warn" title="The plan cannot be changed now" actions={<LinkButton size="sm" href="/billing">Overview</LinkButton>}>{shown.error}</Alert>;
  const { preview } = shown;
  const then = price.ok && price.price.amount !== null ? `${moneyText(price.price.amount, price.price.currency)} ${everyText(price.price.interval, price.price.intervalCount)}` : null;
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
