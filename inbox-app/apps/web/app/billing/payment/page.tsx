import { GRACE_DAYS, moneyText } from "@app/core";
import { listBillingInvoices } from "@app/db";
import { PortalButton } from "@/components/billing/Actions";
import { BillingHeader, StripeProblemNote } from "@/components/billing/Parts";
import { Alert, Card, DateTime, DescriptionList, EmptyState, LinkButton, Stack } from "@/components/ui";
import { sellingPage } from "@/lib/billing";

export const dynamic = "force-dynamic";
export const metadata = { title: "Payment · Plan and billing · Inbox app" };

export default async function PaymentPage() {
  const page = await sellingPage();
  if (!page) return null;
  const { subscription, standing, bought, graceUntil, context } = page;
  const base = context.setup.defaultPlan.name;
  if (!subscription || !(page.admin || page.pays)) {
    return (
      <>
        <BillingHeader page={page} title="Payment" />
        {subscription ? <EmptyState icon="lock" title="Shown to the owner, admins and whoever pays" /> : <EmptyState icon="check-circle" title="There is nothing to pay" description={`This company is on ${base}.`} action={page.admin ? <LinkButton href="/billing/plans">See the plans</LinkButton> : undefined} />}
      </>
    );
  }
  const troubled = standing !== "paid";
  const invoices = troubled ? await listBillingInvoices(context) : null;
  const open = invoices?.ok ? invoices.invoices.find((invoice) => invoice.status === "open") : undefined;
  return (
    <>
      <BillingHeader page={page} title="Payment" description={troubled ? "A payment did not go through." : "Payments are up to date."} />
      <Stack gap={5}>
        {standing === "grace" && <Alert tone="warn" title={<>{bought!.name} stays until <DateTime value={graceUntil!} dateOnly /></>}>Nothing is switched off for {GRACE_DAYS} days. If it is still open then, the limits of {base} apply until it is paid. Your mail, rules and records stay as they are.</Alert>}
        {standing === "ended" && <Alert tone="bad" title={`The limits of ${base} apply for now`}>As soon as the payment goes through, {bought!.name} is back by itself. Your mail, rules and records are as they were.</Alert>}
        {invoices && !invoices.ok && <StripeProblemNote error={invoices.error} />}
        {open && (
          <Card title="What is open" footer={<LinkButton size="sm" variant={page.pays ? "primary" : "secondary"} href={`/billing/invoices/${open.id}`}>{page.pays ? "See the invoice and pay it" : "See the invoice"}</LinkButton>}>
            <DescriptionList items={[
              { term: "Amount", detail: <strong>{moneyText(open.remaining, open.currency)}</strong> }, { term: "Invoice", detail: open.number ?? "Without a number" },
              { term: "Next try", detail: open.nextAttemptAt ? <>Stripe tries again on <DateTime value={open.nextAttemptAt} /></> : "Stripe does not try again by itself. Pay the invoice to settle it." },
            ]} />
          </Card>
        )}
        <Card title="Payment method">
          {page.pays ? (
            <Stack gap={4}>
              <p style={{ margin: 0 }}>Your card or bank details are kept by Stripe, not by this app. You see and change them on Stripe’s page.{troubled && " After a change, Stripe uses the new one for its next try."}</p>
              <PortalButton task="payment_method_update" variant={troubled && !open ? "primary" : "secondary"}>Change the payment method</PortalButton>
            </Stack>
          ) : <p style={{ margin: 0 }}>{page.payerName} pays for this plan. Only they can change the payment method. Ask them to look, or <a href="/billing/cancel">end the plan</a>.</p>}
        </Card>
        {!troubled && !subscription.endsAt && subscription.periodEnd && <p className="ui-muted" style={{ margin: 0 }}>The next payment is due on <DateTime value={subscription.periodEnd} dateOnly />.</p>}
        {!troubled && subscription.endsAt && <p className="ui-muted" style={{ margin: 0 }}>No more payments: the plan ends on <DateTime value={subscription.endsAt} dateOnly />.</p>}
      </Stack>
    </>
  );
}
