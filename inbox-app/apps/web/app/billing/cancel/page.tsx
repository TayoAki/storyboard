import { overAfterChange } from "@app/core";
import { CancelButton, ResumeButton } from "@/components/billing/Actions";
import { BillingHeader, OverList, PlanLines } from "@/components/billing/Parts";
import { Alert, Card, DateTime, EmptyState, LinkButton, Stack } from "@/components/ui";
import { sellingPage } from "@/lib/billing";

export const dynamic = "force-dynamic";
export const metadata = { title: "Cancel the plan · Plan and billing · Inbox app" };

export default async function CancelPage() {
  const page = await sellingPage();
  if (!page) return null;
  const { subscription, bought, context } = page;
  const base = context.setup.defaultPlan;
  const over = overAfterChange(base.limits, Object.fromEntries(page.uses.map((use) => [use.key, use.used])) as Parameters<typeof overAfterChange>[1]);
  const working = subscription && ["active", "trialing"].includes(subscription.status);
  return (
    <>
      <BillingHeader page={page} title="Cancel the plan" />
      {!subscription ? <EmptyState icon="info" title="There is no paid plan to cancel" description={`This mailbox is on ${base.name}.`} action={<LinkButton href="/billing">Overview</LinkButton>} />
        : !(page.admin || page.pays) ? <EmptyState icon="lock" title="Only the owner, admins and whoever pays can cancel" />
        : subscription.endsAt && working ? (
          <Card title={<>{bought!.name} is cancelled and ends on <DateTime value={subscription.endsAt} dateOnly /></>}>
            <Stack gap={4}>
              <p style={{ margin: 0 }}>It is not charged again.</p>
              {page.pays && page.admin ? <><p style={{ margin: 0 }}>Changed your mind? Then it renews on that day as before, and is charged then.</p><ResumeButton /></> : <p className="ui-muted" style={{ margin: 0 }}>{page.pays ? "Only an admin of the mailbox can take this back." : `Only ${page.payerName} can take this back.`}</p>}
            </Stack>
          </Card>
        ) : (
          <Stack gap={5}>
            {!page.pays && <Alert tone="info">{page.payerName} pays for this plan. They see in the history that you ended it.</Alert>}
            <Card title={`If you cancel ${bought!.name}`} tone="bad">
              <Stack gap={4}>
                <ul style={{ margin: 0, paddingLeft: "1.2em", display: "grid", gap: "var(--s-2)" }}>
                  {working ? <><li>It stays as it is until {subscription.periodEnd ? <DateTime value={subscription.periodEnd} dateOnly /> : "the end of the time already paid"}, because that is paid already. It is not renewed.</li><li>Until then {page.pays ? "you" : "whoever pays"} can take it back.</li></>
                    : <li>It ends now, because a payment is open. Stripe stops trying to collect it. The invoice itself stays on record at Stripe.</li>}
                  <li>Afterwards the limits of {base.name} apply. Nothing is deleted and nobody is removed from the team.</li>
                </ul>
                <CancelButton atOnce={!working} />
              </Stack>
            </Card>
            <OverList over={over} plan={base.name} />
            <Card title={`${base.name}, the plan afterwards`}><PlanLines plan={base} /></Card>
          </Stack>
        )}
    </>
  );
}
