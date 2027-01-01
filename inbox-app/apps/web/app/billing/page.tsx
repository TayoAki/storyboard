import { overAfterChange } from "@app/core";
import { currentDiscounts, usageResetsAt } from "@app/db";
import { ResumeButton } from "@/components/billing/Actions";
import { BillingHeader, OverList, PlanLines, StripeProblemNote, UseBar } from "@/components/billing/Parts";
import { chargedText, discountText } from "@/components/billing/words";
import { Alert, Badge, Card, DateTime, DescriptionList, Grid, LinkButton, Row, Stack } from "@/components/ui";
import { billingPage } from "@/lib/billing";

export const dynamic = "force-dynamic";
export const metadata = { title: "Plan and billing · Inbox app" };

export default async function BillingOverview() {
  const page = await billingPage();
  if (!page) return null;
  const { plan, subscription, standing, bought, uses, context } = page;
  const discounts = context && subscription && (page.admin || page.pays) ? await currentDiscounts(context) : null;
  const used = Object.fromEntries(uses.map((use) => [use.key, use.used])) as Parameters<typeof overAfterChange>[1];
  const ending = subscription?.endsAt && standing === "paid" ? subscription.endsAt : null;
  const mayPay = page.admin && page.pays;
  return (
    <>
      <BillingHeader page={page} title="Plan and billing" description={`The plan of ${page.company.name}, for its people and mailboxes.`} actions={context && page.admin && <LinkButton href="/billing/plans" variant={subscription ? "secondary" : "primary"}>{subscription ? "Change plan" : "See the plans"}</LinkButton>} />
      <Stack gap={5}>
        {standing === "grace" && (
          <Alert tone="warn" title="A payment did not go through" actions={(page.admin || page.pays) && <LinkButton size="sm" href="/billing/payment">See what to do</LinkButton>}>
            Nothing has changed yet. {bought!.name} stays until <DateTime value={page.graceUntil!} dateOnly />.
          </Alert>
        )}
        {standing === "ended" && subscription && (
          <Alert tone="bad" title={`${bought!.name} is on hold because a payment is open`} actions={(page.admin || page.pays) && <LinkButton size="sm" href="/billing/payment">See what to do</LinkButton>}>
            Until it is settled, the limits of {plan.name} apply. No mail and no record was lost.
          </Alert>
        )}
        {ending && (
          <Alert tone="warn" title={<>{plan.name} ends on <DateTime value={ending} dateOnly /></>} actions={mayPay ? <ResumeButton size="sm" /> : undefined}>
            It is not renewed and not charged again. After that, the limits of {context!.setup.defaultPlan.name} apply.
          </Alert>
        )}
        {ending && <OverList over={overAfterChange(context!.setup.defaultPlan.limits, used)} plan={context!.setup.defaultPlan.name} />}
        <Grid min={300}>
          <Card title={plan.name} description={plan.summary} actions={context ? <Badge tone={standing === "grace" ? "warn" : standing === "paid" ? "good" : "neutral"}>{standing === "grace" ? "Payment open" : subscription?.status === "trialing" ? "Free trial" : standing === "paid" ? "Active" : "Not paid for"}</Badge> : <Badge>No plans are sold here</Badge>}>
            <Stack gap={4}>
              {plan.price && <p style={{ margin: 0 }}><strong style={{ fontSize: "1.25rem" }}>{plan.price}</strong> <span className="ui-muted">{plan.period}</span></p>}
              <PlanLines plan={plan} />
              {!context && <p className="ui-muted" style={{ margin: 0 }}>Whoever runs this installation pays for the server and the AI service. You pay nothing here.</p>}
            </Stack>
          </Card>
          <Card title="What is used" actions={<LinkButton size="sm" href="/billing/usage">Details</LinkButton>}>
            <Stack gap={4}>
              {uses.map((use) => <UseBar key={use.key} use={use} />)}
              <p className="ui-muted" style={{ margin: 0 }}>The monthly counts start again on <DateTime value={usageResetsAt()} dateOnly />.</p>
            </Stack>
          </Card>
        </Grid>
        {subscription && (
          <Card title="Payment" footer={
            <Row>
              {(page.admin || page.customer) && <LinkButton size="sm" href="/billing/invoices">Invoices</LinkButton>}
              {page.pays && <LinkButton size="sm" href="/billing/payment">Payment method</LinkButton>}
              {(page.admin || page.pays) && !subscription.endsAt && <LinkButton size="sm" variant="ghost" href="/billing/cancel">Cancel the plan</LinkButton>}
            </Row>
          }>
            <Stack gap={3}>
              <DescriptionList items={[
                { term: "Paid by", detail: page.payerName },
                ...(bought!.perPerson ? [{ term: "Paid for", detail: chargedText(subscription) }] : []),
                ...(subscription.endsAt ? [{ term: "Ends", detail: <DateTime value={subscription.endsAt} dateOnly /> }] : standing === "paid" && subscription.periodEnd ? [{ term: subscription.status === "trialing" ? "First payment" : "Next payment", detail: <DateTime value={subscription.periodEnd} dateOnly /> }] : []),
                ...(discounts?.ok && discounts.discounts.length ? [{ term: "Discount", detail: discounts.discounts.map((entry) => `${entry.name}: ${discountText(entry)}`).join("; ") }] : []),
              ]} />
              {discounts && !discounts.ok && <StripeProblemNote error={discounts.error} />}
              {page.admin && !page.pays && <p className="ui-muted" style={{ margin: 0 }}>Only {page.payerName} can change the plan or the payment method, because it is their money. You can cancel it.</p>}
            </Stack>
          </Card>
        )}
        {context && !subscription && !page.admin && <Alert tone="info">Only the owner and admins of the company can buy a plan.</Alert>}
      </Stack>
    </>
  );
}
