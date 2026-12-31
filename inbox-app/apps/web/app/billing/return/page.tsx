import { WaitForPlan } from "@/components/billing/Actions";
import { BillingHeader } from "@/components/billing/Parts";
import { Card, DateTime, EmptyState, LinkButton, Row } from "@/components/ui";
import { sellingPage } from "@/lib/billing";

export const dynamic = "force-dynamic";
export const metadata = { title: "After paying · Plan and billing · Inbox app" };

/** Where Stripe sends people after paying. Arriving here proves nothing: the plan is there when Stripe says so. */
export default async function ReturnPage() {
  const page = await sellingPage();
  if (!page) return null;
  const { subscription, standing, plan } = page;
  return (
    <>
      <BillingHeader page={page} title="After paying" />
      <Card>
        {subscription && standing === "paid" ? (
          <EmptyState icon="check-circle" title={`${plan.name} is active`} description={subscription.periodEnd && <>It is paid until <DateTime value={subscription.periodEnd} dateOnly />.</>} action={<Row><LinkButton variant="primary" href="/billing">See your plan</LinkButton><LinkButton href="/billing/invoices">Invoice and receipt</LinkButton></Row>} />
        ) : page.admin ? <WaitForPlan /> : <EmptyState icon="info" title="Nothing to see here" action={<LinkButton href="/billing">Overview</LinkButton>} />}
      </Card>
    </>
  );
}
