import { billingAnswer } from "@app/db";
import { PortalButton } from "@/components/billing/Actions";
import { BillingHeader, StripeProblemNote } from "@/components/billing/Parts";
import { Badge, Card, DescriptionList, EmptyState, Stack } from "@/components/ui";
import { sellingPage } from "@/lib/billing";

export const dynamic = "force-dynamic";
export const metadata = { title: "Billing details · Plan and billing · Inbox app" };

const CHECKED: Record<string, { label: string; tone: "good" | "warn" | "neutral" }> = { verified: { label: "Checked", tone: "good" }, unverified: { label: "Could not be confirmed", tone: "warn" }, pending: { label: "Being checked", tone: "neutral" } };

export default async function DetailsPage() {
  const page = await sellingPage();
  if (!page) return null;
  const { customer, context } = page;
  const read = customer ? await billingAnswer(async () => ({ ok: true as const, details: await context.stripe.customerDetails(customer.stripeCustomerId) })) : null;
  return (
    <>
      <BillingHeader page={page} title="Billing details" description="What is printed on your invoices. Stripe keeps it; this app only shows it to you." />
      {!read ? <EmptyState icon="info" title="You have not paid for anything here" description="Each person sees only their own details. Yours are asked for when you buy a plan." /> : !read.ok ? <StripeProblemNote error={read.error} /> : (
        <Card title="On your invoices">
          <Stack gap={4}>
            <DescriptionList items={[
              { term: "Name", detail: read.details.name ?? "Not given" }, { term: "Email for invoices", detail: read.details.email ?? "Not given" },
              { term: "Address", detail: read.details.address.length ? read.details.address.map((line) => <div key={line}>{line}</div>) : "Not given" },
              { term: "Tax number", detail: read.details.taxIds.length ? read.details.taxIds.map((entry) => <div key={entry.value}>{entry.value} {entry.status && CHECKED[entry.status] && <Badge tone={CHECKED[entry.status]!.tone}>{CHECKED[entry.status]!.label}</Badge>}</div>) : "Not given" },
              ...(read.details.exempt === "exempt" ? [{ term: "Tax", detail: "You are marked as exempt." }] : read.details.exempt === "reverse" ? [{ term: "Tax", detail: "You account for the tax yourself (reverse charge)." }] : []),
            ]} />
            <PortalButton task="customer_update">Change them at Stripe</PortalButton>
            <p className="ui-muted" style={{ margin: 0 }}>Changes count for new invoices. Invoices that exist already stay as they are.</p>
          </Stack>
        </Card>
      )}
    </>
  );
}
