import { BillingHeader, PlanLines } from "@/components/billing/Parts";
import { Alert, Badge, Card, Grid, LinkButton, Stack } from "@/components/ui";
import { sellingPage } from "@/lib/billing";

export const dynamic = "force-dynamic";
export const metadata = { title: "Plans · Plan and billing · Inbox app" };

export default async function PlansPage() {
  const page = await sellingPage();
  if (!page) return null;
  const { subscription, bought, context } = page;
  const currentId = subscription ? bought!.id : context.setup.defaultPlan.id;
  return (
    <>
      <BillingHeader page={page} title="Plans" description="A plan is for the whole company, with all its people and mailboxes. One person pays." />
      <Stack gap={5}>
        {!page.admin && <Alert tone="info">Only the owner and admins of the company can buy or change a plan.</Alert>}
        {page.admin && subscription && !page.pays && <Alert tone="info" title={`${page.payerName} pays for ${bought!.name}`}>Only they can change it. You can <a href="/billing/cancel">cancel it</a> and buy a plan of your own when it has ended.</Alert>}
        <Grid min={220}>
          {context.setup.plans.map((plan) => {
            const current = plan.id === currentId;
            return (
              <Card key={plan.id} fill title={plan.name} description={plan.summary} actions={current && <Badge tone="accent">Your plan</Badge>}
                footer={current || !page.admin ? undefined : plan.stripePrice && (!subscription || page.pays) ? <LinkButton href={`/billing/plans/${plan.id}`} variant={subscription ? "secondary" : "primary"}>{subscription ? "See what the change costs" : `Choose ${plan.name}`}</LinkButton> : plan.isDefault && subscription && !subscription.endsAt ? <LinkButton href="/billing/cancel">Go back to {plan.name}</LinkButton> : undefined}>
                <Stack gap={4}>
                  <p style={{ margin: 0 }}><strong style={{ fontSize: "1.25rem" }}>{plan.price}</strong> <span className="ui-muted">{plan.period}</span></p>
                  <PlanLines plan={plan} />
                  {!plan.stripePrice && !plan.isDefault && <p className="ui-muted" style={{ margin: 0 }}>This plan cannot be bought in the app. Ask whoever runs this installation.</p>}
                </Stack>
              </Card>
            );
          })}
        </Grid>
      </Stack>
    </>
  );
}
